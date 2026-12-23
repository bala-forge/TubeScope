import os
import math
import re
import json
import subprocess
import threading
import time
from collections import deque
from urllib.parse import urlsplit
import webbrowser
from datetime import datetime, timedelta, timezone
from flask import Flask, request, jsonify, send_file, Response, render_template
from research import research, region
from engines.analytics import analyze
from engines import shorts, media, framing, archive, regions, channel, roi
from engines.pipelines import Pipelines
from pathlib import Path
import shutil
import tempfile
import uuid
import yt_dlp

try:
    from google.oauth2.credentials import Credentials
    from google_auth_oauthlib.flow import InstalledAppFlow
    from google.auth.transport.requests import Request
    from googleapiclient.discovery import build
    from googleapiclient.http import MediaFileUpload
    GOOGLE_API_AVAILABLE = True
except ImportError:
    GOOGLE_API_AVAILABLE = False

import logging


class PrivateCallback(logging.Filter):
    def filter(self,record):
        message=record.getMessage()
        return not ('code=' in message or 'state=' in message)


logging.getLogger('werkzeug').addFilter(PrivateCallback())
app = Flask(__name__)
app.register_blueprint(research)
app.config.update(TRUSTED_HOSTS=['localhost', '127.0.0.1', '[::1]'], MAX_CONTENT_LENGTH=6_000_000)


@app.before_request
def local_requests():
    # A browser showing some other website must not control this desktop app.
    if request.path.startswith('/api/') and (
        request.headers.get('Sec-Fetch-Site') == 'cross-site'
        or request.headers.get('Origin', request.host_url.rstrip('/')) != request.host_url.rstrip('/')
    ):
        return jsonify(error='Use the local dashboard.'), 403


@app.after_request
def security_headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['Referrer-Policy'] = 'no-referrer'
    return response

APP_DIR = os.path.dirname(os.path.abspath(__file__))
CLIENT_SECRETS_PATH = os.path.join(APP_DIR, "client_secret.json")
TOKEN_PATH = os.path.join(APP_DIR, "token.json")
DEFAULT_BACKUP_DIR = os.path.join(os.path.expanduser("~"), "YouTube_Backups")
CONFIG_PATH = os.path.join(APP_DIR, "tubescope.config.json")


def load_config():
    """Local settings that stay off GitHub. See tubescope.config.example.json."""
    try:
        with open(CONFIG_PATH, encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as error:
        raise SystemExit(f"Fix tubescope.config.json: {error}")
    return data if isinstance(data, dict) else {}


def auto_upload_channel(config):
    """The channel that automatic publishing uploads to, or ('', '') when not set."""
    target = config.get("auto_upload_channel")
    if not isinstance(target, dict):
        return "", ""
    key, name = target.get("id"), target.get("name")
    if not (isinstance(key, str) and re.fullmatch(r"UC[\w-]{22}", key) and isinstance(name, str) and name.strip()):
        return "", ""
    return key, name.strip()[:40]


CONFIG = load_config()
AUTO_CHANNEL_ID, AUTO_CHANNEL_NAME = auto_upload_channel(CONFIG)


def youtube_api_key():
    """A YouTube Data API key for public videos, or ''.

    The YOUTUBE_API_KEY environment variable wins when set; otherwise
    youtube_api_key from tubescope.config.json. It reads public data only.
    """
    if "YOUTUBE_API_KEY" in os.environ:
        return os.environ["YOUTUBE_API_KEY"].strip()
    key = CONFIG.get("youtube_api_key")
    return key.strip() if isinstance(key, str) else ""

MANAGE_SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl'
ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly"
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]
VIDEO_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".avi", ".flv")
THUMB_EXTS = (".jpg", ".jpeg", ".png", ".webp")
CONVERT_TIMEOUT = 4 * 3600  # Long 4K sources can take hours; never wait forever.

STATE = {
    "busy": False,
    "task": "idle",
    "progress": 0.0,
    "status_text": "Ready",
    "logs": ["[SYSTEM] YouTube Channel Studio Dashboard ready (Videos/Shorts + Scheduler)."],
    "backup_dir": DEFAULT_BACKUP_DIR,
}


def add_log(msg: str):
    STATE["logs"].append(msg)
    if len(STATE["logs"]) > 300:
        STATE["logs"] = STATE["logs"][-300:]


pipelines = Pipelines(STATE, add_log)
_jobs = pipelines.lock


def probe_video_info(video_path: str) -> dict:
    try:
        return framing.probe(video_path)
    except (OSError, subprocess.SubprocessError, ValueError, ZeroDivisionError):
        return {"codec":"unknown", "width":0, "height":0}


def ensure_youtube_ready_mp4(video_path: str, upload_type: str = "auto", *, work=None, progress=None) -> str:
    """Make a square-pixel MP4 in the requested format, preserving original footage."""
    info = probe_video_info(video_path)
    w,h = framing.display_size(info)
    if not w or not h:
        raise ValueError('No readable video. Import a complete recording before uploading.')
    kind = ('short' if h>w else 'video') if upload_type=='auto' else upload_type
    x,y = framing.RATIOS[kind]
    add_log(f"[CHECK] {info['codec']} · {w}×{h} displayed · {kind.title()} {x}:{y}")
    reframe = not framing.matches(info,kind) or w%2 or h%2
    if not reframe and info['codec']=='h264' and video_path.lower().endswith('.mp4'):
        return video_path
    shorts.reserve(os.path.dirname(os.path.realpath(video_path)))

    base, _ = os.path.splitext(video_path)
    suffix = f"_{kind}_ready.mp4" if reframe else "_youtube_ready.mp4"
    ready_path = str(Path(work)/("upload"+suffix)) if work else f"{base}{suffix}"
    if os.path.islink(ready_path):
        raise ValueError('Use a local conversion destination.')
    if progress:
        progress(0)
    else:
        pipelines.current()["status_text"] = f"Preparing {kind} · {x}:{y} H.264 MP4"
    add_log(f"[CONVERT] Preparing '{os.path.basename(video_path)}' -> {os.path.basename(ready_path)}...")

    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", video_path]
    if reframe:
        cmd += ["-filter_complex_threads","2","-filter_complex",framing.full_frame(x*120,y*120),
                "-map","[v]"]
    else:
        cmd += ["-map","0:v:0"]
    cmd += [
        "-map", "0:a:0?",
        "-c:v", "libx264",
        "-threads", "3",
        "-preset", "fast",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        ready_path,
    ]
    try:
        if progress:
            duration,_ = shorts.inspect_media(video_path)
            res = media.ffmpeg_progress(cmd,duration,progress,CONVERT_TIMEOUT)
        else:
            res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                 timeout=CONVERT_TIMEOUT)
    except subprocess.TimeoutExpired:
        # Never leave a truncated file that a later upload would treat as ready.
        if os.path.exists(ready_path):
            os.remove(ready_path)
        raise RuntimeError(f"FFmpeg conversion took longer than {CONVERT_TIMEOUT // 3600} hours and was stopped.")
    if res.returncode != 0 or not os.path.isfile(ready_path):
        if os.path.exists(ready_path):
            os.remove(ready_path)
        raise RuntimeError(f"FFmpeg conversion failed: {res.stderr[-300:]}")
    try:
        framing.verify(ready_path,kind)
    except (OSError, ValueError, subprocess.SubprocessError):
        os.remove(ready_path)
        raise
    return ready_path


def format_metadata_txt(info_dict: dict, output_path: str):
    title = info_dict.get("title", "N/A")
    video_id = info_dict.get("id", "N/A")
    url = info_dict.get("webpage_url", "N/A")
    upload_date = info_dict.get("upload_date", "N/A")
    if upload_date and len(upload_date) == 8:
        upload_date = f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:]}"

    content = f"""TITLE: {title}
VIDEO ID: {video_id}
URL: {url}
UPLOADER: {info_dict.get("uploader", "N/A")}
UPLOAD DATE: {upload_date}
DURATION: {info_dict.get("duration_string", "N/A")}
VIEWS: {info_dict.get("view_count", "N/A")}
LIKES: {info_dict.get("like_count", "N/A")}
CATEGORIES: {', '.join(info_dict.get("categories") or []) or 'None'}
TAGS: {', '.join(info_dict.get("tags") or []) or 'None'}

================ DESCRIPTION ================
{info_dict.get("description", "")}
"""
    with open(os.path.join(output_path, "metadata.txt"), "w", encoding="utf-8") as f:
        f.write(content)


def load_folder_metadata(folder_path: str, include_chapters=False) -> dict:
    data = {
        "folder": folder_path,
        "folder_name": os.path.basename(folder_path),
        "video_file": "",
        "thumbnail_file": "",
        "title": os.path.basename(folder_path),
        "description": "",
        "tags": "",
        "media_type": "video",
    }
    if not os.path.isdir(folder_path):
        return data

    files = sorted(os.listdir(folder_path))
    vids = [f for f in files if f.lower().endswith(VIDEO_EXTS) and not re.search(r"\.f\d+\.", f)]
    vids = [f for f in vids if not os.path.islink(os.path.join(folder_path, f))]

    if vids:
        ready = [f for f in vids if f.endswith("_ready.mp4")]
        chosen = sorted([v for v in vids if v not in ready] or ready, key=lambda fn: os.path.getsize(os.path.join(folder_path, fn)), reverse=True)[0]
        data["video_file"] = os.path.join(folder_path, chosen)
        data["title"] = re.sub(r"_(youtube|short|video)_ready$", "", os.path.splitext(chosen)[0])

    for f in files:
        if f.lower().endswith(THUMB_EXTS) and not os.path.islink(os.path.join(folder_path,f)):
            data["thumbnail_file"] = os.path.join(folder_path, f)
            break

    meta_txt = os.path.join(folder_path, "metadata.txt")
    if os.path.isfile(meta_txt):
        with open(meta_txt, "r", encoding="utf-8", errors="replace") as f:
            raw = f.read()
        t_m = re.search(r"^TITLE:\s*(.+)$", raw, re.MULTILINE)
        if t_m and t_m.group(1).strip() != "N/A":
            data["title"] = t_m.group(1).strip()
        tag_m = re.search(r"^TAGS:\s*(.+)$", raw, re.MULTILINE)
        if tag_m and tag_m.group(1).strip().lower() not in ("none", "n/a", ""):
            data["tags"] = tag_m.group(1).strip()
        desc_split = re.split(r"=+\s*DESCRIPTION\s*=+\s*\n?", raw, maxsplit=1)
        if len(desc_split) == 2:
            data["description"] = desc_split[1].strip()
        if re.search(r"^URL: [^\n]+/shorts/",raw,re.MULTILINE|re.I):
            data["media_type"] = "short"

    json_files = [f for f in files if f.endswith(".info.json")]
    manifest = archive.read(Path(folder_path)/archive.MANIFEST) if archive.MANIFEST in files else {}
    if manifest.get('schema')=='tubescope.archive.1':
        json_files.insert(0, archive.MANIFEST)
    if data["video_file"] and archive.RECEIPT in files:
        data["uploaded_id"] = archive.uploaded(Path(data["video_file"]))
    detected_from_json = False
    if json_files:
        try:
            if json_files[0] == archive.MANIFEST:
                info = manifest
            else:
                with open(os.path.join(folder_path, json_files[0]), "r", encoding="utf-8") as jf:
                    info = json.load(jf)
            data.update(
                channel=info.get("channel") or info.get("uploader"),
                channel_id=info.get("channel_id"),
                video_id=info.get("id"), views=info.get("view_count"),
                likes=info.get("like_count"), comments=info.get("comment_count"),
                published=info.get("upload_date"), snapshot=info.get("epoch"),
                duration=info.get("duration_string"),
            )
            if info.get('schema') == 'tubescope.archive.1':
                data['archive_files'] = info.get('files', [])
                data['size_bytes'] = info.get('size_bytes')
                data['description'] = info.get('description') or ''
                data['tags'] = ', '.join(info.get('tags') or [])
            if include_chapters:
                data["chapters"] = [c for c in info.get("chapters") or [] if isinstance(c, dict)]
            if info.get('generated_clip') or info.get('generated_short'):
                data['generated_clip'] = True
                data['width'],data['height'] = info.get('width'),info.get('height')
                for field in ('generated_short','start','length','source_title','source_id','created','uploaded_id','batch','position','layout','tracking','motion','picked','scene_cuts','cut_mode'):
                    data[field] = info.get(field)
            if info.get("title"):
                data["title"] = info["title"]
            if info.get("description") and not data["description"]:
                data["description"] = info["description"]
            if info.get("tags") and not data["tags"]:
                data["tags"] = ", ".join(info["tags"])
            w, h = info.get("width") or 0, info.get("height") or 0
            wp_url = (info.get("webpage_url") or "").lower()
            if data.get('generated_clip') and info.get('format')=='video':
                data['media_type']='video'
                detected_from_json=True
            elif info.get('generated_short') or data['media_type']=='short' or "/shorts/" in wp_url or (h > w and h > 0) or '#shorts' in data['title'].lower():
                data["media_type"] = "short"
                detected_from_json = True
            elif w >= h and w > 0:
                data["media_type"] = "video"
                detected_from_json = True
        except Exception:
            pass

    if not detected_from_json and data["video_file"]:
        vinfo = probe_video_info(data["video_file"])
        width,height = framing.display_size(vinfo)
        if height > width and height > 0:
            data["media_type"] = "short"
        elif "#shorts" in data["title"].lower():
            data["media_type"] = "short"

    if data['video_file']:
        try:
            stat = os.stat(data['video_file'])
            data['file_signature'] = f'{stat.st_dev}:{stat.st_ino}:{stat.st_size}:{stat.st_mtime_ns}'
        except OSError:
            pass
    return data


def scan_library(root_dir: str) -> list:
    items = []
    if not os.path.isdir(root_dir):
        return items
    for dirpath, directories, filenames in os.walk(root_dir):
        directories[:] = [d for d in directories if not d.startswith('.work-')]
        if any(f.lower().endswith(VIDEO_EXTS) for f in filenames):
            item = load_folder_metadata(dirpath)
            if item['video_file']:
                items.append(item)
    items.sort(key=lambda x: x["folder_name"], reverse=True)
    return items


def flatten_entries(entries, out_list, seen_ids, parent_hint=""):
    for e in entries or []:
        if not e:
            continue
        if e.get("entries"):
            hint = f"{parent_hint} {(e.get('title') or '')} {(e.get('webpage_url') or '')}".lower()
            flatten_entries(e["entries"], out_list, seen_ids, hint)
        else:
            vid = e.get("id")
            if not vid or vid in seen_ids or e.get('live_status') in ('is_live','is_upcoming'):
                continue
            if not re.fullmatch(r'[A-Za-z0-9_-]{11}',str(vid)):
                continue
            seen_ids.add(vid)
            url = e.get("webpage_url") or e.get("url") or f"https://www.youtube.com/watch?v={vid}"
            if not is_youtube_url(url) or archive.video_id(url)!=vid:
                url = f"https://www.youtube.com/watch?v={vid}"

            title = e.get("title") or vid
            dur = e.get("duration") or 0
            is_short = (
                "/shorts/" in url.lower()
                or "shorts" in parent_hint
                or ("#shorts" in title.lower() and (not dur or dur <= 180))
            )
            thumbs = e.get("thumbnails") or []
            thumb = thumbs[-1].get("url", "") if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
            out_list.append({
                "id": vid,
                "title": title,
                "url": url,
                "duration": e.get("duration_string") or "",
                "thumbnail": thumb,
                "media_type": "short" if is_short else "video",
            })


def parse_local_schedule_to_utc_iso(dt_str: str) -> str:
    """Converts HTML datetime-local (YYYY-MM-DDTHH:MM) in local timezone to UTC RFC3339."""
    if not dt_str:
        return ""
    dt = datetime.fromisoformat(dt_str)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


_oauth_lock = threading.Lock()


def get_youtube_service(interactive=True):
    # The chart and the current channel can load at the same time on first render.
    # Refresh the shared credential once, then give each request its own API client.
    with _oauth_lock:
        creds = youtube_credentials(interactive)
    return build("youtube", "v3", credentials=creds)


def youtube_credentials(interactive):
    if not GOOGLE_API_AVAILABLE:
        raise RuntimeError("Google API packages not installed.")
    creds = None
    if os.path.exists(TOKEN_PATH):
        creds = Credentials.from_authorized_user_file(TOKEN_PATH)
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            add_log("[AUTH] Refreshing OAuth token...")
            creds.refresh(Request())
        else:
            if not interactive:
                raise RuntimeError("Sign in to YouTube in Settings.")
            if not os.path.exists(CLIENT_SECRETS_PATH):
                raise FileNotFoundError("Missing client_secret.json. Upload it in Settings & OAuth first.")
            add_log("[AUTH] Opening browser for Google OAuth sign-in...")
            flow = InstalledAppFlow.from_client_secrets_file(CLIENT_SECRETS_PATH, SCOPES)
            # A closed Google tab must not hold the sign-in lock forever.
            creds = flow.run_local_server(port=0, timeout_seconds=180, bind_addr='127.0.0.1')
        write_private(TOKEN_PATH, creds.to_json())
    return creds


def write_private(path, text):
    """Replace a file atomically, readable only by this user (mode 600)."""
    with tempfile.NamedTemporaryFile('w', dir=os.path.dirname(path), delete=False, encoding='utf-8') as out:
        out.write(text)
    try:
        os.replace(out.name, path)
    except OSError:
        os.unlink(out.name)
        raise


def download_selected_worker(urls, output_dir, opt_thumb, opt_subs, opt_json, opt_comments, reuse=True):
    row = pipelines.current()
    root = Path(output_dir).resolve()
    root.mkdir(parents=True,exist_ok=True)
    existing = {item['video_id']:item for item in scan_library(str(root))
                if item.get('video_id') and not item.get('generated_clip')} if reuse else {}
    row['results'] = []
    def hook(event):
        total = event.get('total_bytes') or event.get('total_bytes_estimate')
        if event.get('status') == 'downloading' and total:
            pct = min(100,100*(event.get('downloaded_bytes') or 0)/total)
            row.update(progress=round((100*(idx-1)+pct)/len(urls),1),
                       status_text=f'[{idx}/{len(urls)}] Downloading · {pct:.0f}%')
            shorts.reserve(root)
    opts = dict(outtmpl='%(uploader).80B/%(upload_date)s - %(title).100B [%(id)s]/video.%(ext)s',
                format_sort=['res:1080','vcodec:h264','acodec:m4a','ext:mp4:m4a'],
                writedescription=False, writeinfojson=opt_json or opt_comments, writethumbnail=opt_thumb,
                writesubtitles=opt_subs, writeautomaticsub=opt_subs, subtitleslangs=['en.*','hi.*','te.*'],
                getcomments=opt_comments, progress_hooks=[hook])
    if opt_thumb:
        opts['postprocessors'] = [{'key':'FFmpegThumbnailsConvertor','format':'jpg'}]
    successful = reused = 0
    for idx,url in enumerate(urls,1):
        row.update(progress=round(100*(idx-1)/len(urls),1), status_text=f'[{idx}/{len(urls)}] Getting video')
        try:
            prior = existing.get(archive.video_id(url))
            if prior:
                try:
                    shorts.inspect_media(prior['video_file'])
                except (OSError, ValueError, subprocess.SubprocessError):
                    pass
                else:
                    row['results'].append(dict(folder=prior['folder'], title=prior['title'], state='In library'))
                    reused += 1
                    continue
            shorts.reserve(root)
            with tempfile.TemporaryDirectory(prefix='.work-',dir=root) as tmp:
                video,info = media.download(url,Path(tmp),opts,lambda msg:add_log('[WARN] '+msg),shorts.inspect_media)
                folder = video.parent
                parent = root/folder.parent.name
                if parent.is_symlink() or parent.resolve().parent != root:
                    raise ValueError('Invalid channel folder.')
                parent.mkdir(exist_ok=True)
                target = parent/folder.name
                if target.exists() or target.is_symlink():
                    target = parent/(folder.name+'-'+uuid.uuid4().hex[:8])
                format_metadata_txt(info, folder)
                archive.write(video, info, opt_thumb, lambda msg:add_log('[WARN] '+msg))
                folder.rename(target)
                successful += 1
                row['results'].append(dict(folder=str(target), title=info.get('title') or info['id'], state='Saved'))
                pipelines.changed()
                add_log(f'[VIDEO {idx}/{len(urls)}] {target.name} / {video.name}')
        except Exception as error:
            row['results'].append(dict(url=url, title=archive.video_id(url), state='Failed', error=media.explain(error)))
            pipelines.failure(f'Download {idx}/{len(urls)}',error)
    summary = f'Downloaded {successful} of {len(urls)} items'
    if reused:
        summary += f' · {reused} already in library'
    row.update(progress=100,status_text=summary)
    add_log('[DONE] '+row['status_text'])


def upload_one_video(youtube, folder, title, tags_raw, description, privacy, upload_type="auto", publish_at_utc="", idx=1, total=1, publishing=None):
    row = pipelines.current()
    row.update(progress=round(100*(idx-1)/total,1), status_text=f'[{idx}/{total}] Preparing video')
    meta = load_folder_metadata(folder)
    if meta.get('uploaded_id'):
        raise ValueError('Already uploaded. Open the existing video from the library.')
    video_file = meta["video_file"]
    thumb_file = meta["thumbnail_file"]
    if not library_folder(folder):
        raise ValueError('The selected folder is no longer in the current library.')
    if not video_file or not os.path.isfile(video_file):
        raise FileNotFoundError(f"No video file found in {folder}")

    originals = [f for f in os.listdir(folder) if f.lower().endswith(VIDEO_EXTS)
                 and not re.search(r'\.f\d+\.|_(?:short|youtube|video)_ready\.mp4$',f)]
    if len(originals)>1:
        raise ValueError('This folder contains multiple videos. Use Import video to select the exact file.')
    if not os.path.getsize(video_file):
        raise ValueError('The video file is empty.')
    if upload_type == 'auto':
        upload_type = meta['media_type']
    source_fingerprint = archive.fingerprint(Path(video_file))

    final_title = (title or meta["title"]).strip()
    final_desc = (description if description is not None else meta["description"]).strip()
    tags = [t.strip() for t in tags_raw.split(",") if t.strip()]

    if upload_type == "short":
        if "#shorts" not in final_title.lower() and "#shorts" not in final_desc.lower():
            final_desc = (final_desc + "\n\n#Shorts").strip()
        if "shorts" not in [t.lower() for t in tags]:
            tags.append("Shorts")

    if not final_title or any(c in final_title+final_desc for c in '<>'):
        raise ValueError('Enter a title and remove angle brackets from the title and description.')
    if publish_at_utc and datetime.fromisoformat(publish_at_utc.replace('Z','+00:00')) <= datetime.now(timezone.utc):
        raise ValueError('The scheduled time passed while queued. Choose a later time.')
    safe_tags = []
    used = 0
    for tag in tags:
        size = len(tag) + (2 if ' ' in tag else 0) + bool(safe_tags)
        if used+size <= 500 and len(safe_tags)<30:
            safe_tags.append(tag)
            used += size
    safe_desc = final_desc.encode('utf-8')[:5000].decode('utf-8','ignore')
    if len(safe_tags)!=len(tags) or final_desc!=safe_desc or len(final_title)>100:
        add_log(f'[WARN] Video {idx} · trimmed metadata to YouTube limits.')
    publishing = publishing or {}
    status_obj = {"privacyStatus": privacy}
    if publish_at_utc:
        # YouTube Data API v3 requires privacyStatus='private' when publishAt is set
        status_obj = {"privacyStatus": "private", "publishAt": publish_at_utc}

    if publishing.get("audience") in ("kids", "general"):
        status_obj["selfDeclaredMadeForKids"] = publishing["audience"] == "kids"
    body = {
        "snippet": {
            "title": final_title[:100],
            "description": safe_desc,
            "tags": safe_tags,
            "categoryId": publishing.get("category","22"),
        },
        "status": status_obj,
    }

    # A conversion is only needed until the resumable request ends. Never overwrite
    # an existing sibling of the original or accumulate a second copy of each file.
    def preparing(pct):
        row.update(progress=round(((idx-1)*100+pct*.5)/total,1),
                   status_text=f'[{idx}/{total}] Converting {final_title[:40]} · {pct}%')
    with tempfile.TemporaryDirectory(prefix='.work-',dir=folder) as tmp:
        upload_file = ensure_youtube_ready_mp4(video_file, upload_type=upload_type,work=tmp,progress=preparing)
        prepared = 50 if upload_file != video_file else 0
        row['progress'] = round(((idx-1)*100+prepared)/total,1)
        sched_note = f" | Scheduled: {publish_at_utc}" if publish_at_utc else f" | {privacy}"
        add_log(f"[UPLOAD {idx}/{total}] ({upload_type.upper()}) {os.path.basename(upload_file)}{sched_note}")

        row["status_text"] = f"[{idx}/{total}] Uploading {final_title[:55]}"
        if publishing.get('roi_event'):
            event=publishing['roi_event']
            item=roi_source(youtube,event)
            credit=roi.draft(item,'',dict(id=AUTO_CHANNEL_ID,title=AUTO_CHANNEL_NAME))['credit']
            if (not AUTO_CHANNEL_ID or publishing.get('destination')!=AUTO_CHANNEL_ID or meta.get('video_id')!=event[1]
                    or not safe_desc.startswith(credit) or not credit):
                raise ValueError('ROI destination, source or attribution changed.')
        upload_media = MediaFileUpload(upload_file, mimetype="video/mp4", chunksize=1024 * 1024 * 4, resumable=True)
        try:
            req = youtube.videos().insert(part="snippet,status", body=body, media_body=upload_media,
                                          notifySubscribers=publishing.get('notify',True))
            response = None
            while response is None:
                status, response = req.next_chunk(num_retries=3)
                if status:
                    pct = round(status.progress() * 100, 1)
                    row.update(progress=round(((idx-1)*100+prepared+(100-prepared)*pct/100)/total,1),
                               status_text=f'[{idx}/{total}] Uploading {final_title[:45]} · {pct}%')
        finally:
            upload_media.stream().close()

    video_id = response.get("id")
    if not video_id:
        raise ValueError('YouTube did not return an upload ID')
    add_log(f"[SUCCESS {idx}/{total}] https://youtu.be/{video_id}")
    if monitor.thread and idx==total:
        monitor.configure(refresh=True)
    if meta.get('generated_clip'):
        try:
            clip, fields = shorts.clip_folder(STATE['backup_dir'], folder)
            fields.update(uploaded_id=video_id)
            shorts.save_metadata(clip, fields)
        except (OSError, ValueError):
            add_log('[WARN] Upload completed but local status could not be saved.')

    else:
        try:
            archive.record(Path(video_file),source_fingerprint,video_id,body)
        except (OSError,ValueError):
            add_log('[WARN] Upload completed but the local receipt could not be saved.')
    pipelines.changed()
    if thumb_file and os.path.isfile(thumb_file) and video_id:
        try:
            thumb_media = MediaFileUpload(thumb_file)
            try:
                youtube.thumbnails().set(videoId=video_id, media_body=thumb_media).execute()
            finally:
                thumb_media.stream().close()
            add_log(f"[THUMBNAIL] Applied {os.path.basename(thumb_file)}")
        except Exception as te:
            add_log(f"[WARN] Thumbnail skipped: {media.explain(te)}")
    return video_id


UPLOAD_ACCOUNTS = Path(APP_DIR)/'.upload-accounts'
# Keep one-time OAuth state in memory. No credentials go in browser storage.
_pending_signins = {}
_signin_lock = threading.Lock()


def start_destination(flow):
    import secrets
    flow.redirect_uri=request.host_url
    flow.autogenerate_code_verifier=True
    url,state=flow.authorization_url(prompt='select_account consent',access_type='offline')
    if urlsplit(url).netloc!='accounts.google.com' or urlsplit(url).scheme!='https':
        raise ValueError('Unexpected sign-in host')
    now=time.monotonic()
    nonce=secrets.token_urlsafe(32)
    with _signin_lock:
        for key,(_,expiry,_) in list(_pending_signins.items()):
            if expiry<=now:
                del _pending_signins[key]
        if len(_pending_signins)>=32:
            return jsonify(error='Too many active sign-ins. Try again in 15 minutes.'),429
        _pending_signins[state]=(flow,now+900,nonce)
    response=jsonify(url=url)
    response.set_cookie('ts_consent',nonce,httponly=True,samesite='Lax',max_age=900)
    response.headers['Cache-Control']='no-store'
    return response


@app.post('/api/upload_signin')
def upload_signin():
    body=request.get_json(silent=True)
    if not isinstance(body,dict) or not isinstance(body.get('state'),str):
        return jsonify(error='Refresh Settings to start a new sign-in.'),400
    with _signin_lock:
        item=_pending_signins.get(body['state'])
        if not item or item[1]<=time.monotonic() or request.cookies.get('ts_consent')!=item[2]:
            return jsonify(error='Sign-in expired or the browser changed. Start again in the same browser.'),400
        flow,_,_=_pending_signins.pop(body['state'])
    if not body.get('code') or body.get('error'):
        return jsonify(error='Google access was cancelled or denied. Check the project test user and grant both YouTube permissions.'),403
    try:
        flow.fetch_token(code=body['code'],timeout=30)
        creds=flow.credentials
    except Exception:
        return jsonify(error='Google could not exchange the sign-in code. Check your Desktop JSON and try again.'),502
    return save_destination(creds)


@app.route('/api/upload_accounts',methods=['GET','POST'])
def upload_accounts():
    if request.method=='GET':
        rows={}
        for path in UPLOAD_ACCOUNTS.glob('UC*.json'):
            if roi.ID.fullmatch(path.stem):
                try:
                    title=json.loads(path.read_text(encoding='utf-8'))['title']
                except (OSError,ValueError,KeyError,TypeError):
                    add_log(f'[WARN] Skipped unreadable upload account file {path.name}.')
                    continue
                if isinstance(title,str):
                    rows[path.stem]=title
        return jsonify(accounts=rows)
    body=request.get_json(silent=True)
    if not isinstance(body,dict):
        return jsonify(error='Check the account request.'),400
    if body.get('action')=='remove':
        key=body.get('id')
        if not isinstance(key,str) or not roi.ID.fullmatch(key):
            return jsonify(error='Unknown destination.'),400
        with _jobs:
            if STATE.get('_lanes',{}).get('upload'):
                return jsonify(error='Wait for uploads to finish.'),409
            (UPLOAD_ACCOUNTS/(key+'.json')).unlink(missing_ok=True)
        return jsonify(ok=True)
    if body.get('action')!='add':
        return jsonify(error='Choose Add upload channel.'),400
    try:
        import tempfile
        if 'desktop' in body:
            config=body['desktop']
            if (not isinstance(config,dict) or
                    not all(isinstance(config.get(k),str) and 0<len(config[k])<1024
                            for k in ('client_id','client_secret')) or
                    not config['client_id'].endswith('.apps.googleusercontent.com')):
                return jsonify(error='Choose a Google Desktop OAuth client JSON file.'),400
            # Only trust Google endpoints, regardless of URLs in the selected JSON.
            flow=InstalledAppFlow.from_client_config({'installed':{
                'client_id':config['client_id'], 'client_secret':config['client_secret'],
                'auth_uri':'https://accounts.google.com/o/oauth2/auth',
                'token_uri':'https://oauth2.googleapis.com/token'}},SCOPES)
        else:
            flow=InstalledAppFlow.from_client_secrets_file(CLIENT_SECRETS_PATH,SCOPES)
        if body.get('redirect') is True:
            return start_destination(flow)
        if 'session' in body:
            return jsonify(error='Reload TubeScope to use same-tab Google sign-in.'),409
        creds=flow.run_local_server(port=0,prompt='select_account consent',timeout_seconds=300,
                                    bind_addr='127.0.0.1',authorization_prompt_message=None)
    except Exception:
        return jsonify(error='Unable to start Google sign-in. Check your Desktop OAuth JSON.'),502
    return save_destination(creds)


def save_destination(creds):
    if not creds.refresh_token or not set(SCOPES).issubset(creds.granted_scopes or creds.scopes or []):
        return jsonify(error='Allow both YouTube permissions to save this channel.'),403
    try:
        yt=build('youtube','v3',credentials=creds)
        rows=yt.channels().list(part='snippet',mine=True).execute().get('items',[])
        if not rows:
            return jsonify(error='Google signed in, but this account has no YouTube channel. Choose the channel owner or Brand Account.'),404
        owner=rows[0]
    except Exception:
        return jsonify(error='Google signed in, but YouTube could not verify the channel. Check YouTube Data API v3 access for this project.'),502
    try:
        key=owner['id']
        if not roi.ID.fullmatch(key):
            raise ValueError()
        UPLOAD_ACCOUNTS.mkdir(mode=0o700,exist_ok=True)
        title=owner['snippet']['title']
        with tempfile.NamedTemporaryFile('w',dir=UPLOAD_ACCOUNTS,delete=False) as out:
            json.dump(dict(title=title,credentials=json.loads(creds.to_json())),out)
        os.replace(out.name,UPLOAD_ACCOUNTS/(key+'.json'))
        return jsonify(channel=title,id=key)
    except Exception:
        return jsonify(error='Channel verified but saving the local login failed. Check folder permissions and disk space.'),502


def upload_service(publishing):
    key=(publishing or {}).get('destination')
    if not key:
        return get_youtube_service(interactive=False)
    if not isinstance(key,str) or not roi.ID.fullmatch(key):
        raise ValueError('Invalid upload destination.')
    data=json.loads((UPLOAD_ACCOUNTS/(key+'.json')).read_text())
    creds=Credentials.from_authorized_user_info(data['credentials'])
    if not creds.valid:
        creds.refresh(Request())
    yt=build('youtube','v3',credentials=creds)
    if yt.channels().list(part='id',mine=True).execute()['items'][0]['id']!=key:
        raise ValueError('Upload destination changed. Reconnect the channel.')
    add_log('[UPLOAD] Destination · '+data['title'])
    return yt


def single_upload_worker(folder, title, tags_raw, description, privacy, upload_type, schedule_local, publishing=None):
    row = pipelines.current()
    row.update({ "progress": 0.0, "status_text": "Authenticating..."})
    try:
        publish_at_utc = parse_local_schedule_to_utc_iso(schedule_local) if schedule_local else ""
        youtube = upload_service(publishing)
        vid = upload_one_video(youtube, folder, title, tags_raw, description, privacy, upload_type, publish_at_utc, 1, 1, publishing)
        row["progress"] = 100.0
        row["status_text"] = f"Uploaded: https://youtu.be/{vid}"
    except Exception as e:
        row["status_text"] = "Upload error"
        pipelines.failure("Upload",e)


def reusable_video(video, destination):
    status = video.get('status', {})
    snippet = video.get('snippet', {})
    return (status.get('license') == 'creativeCommon' and status.get('privacyStatus') == 'public'
            and status.get('uploadStatus') == 'processed' and not status.get('madeForKids')
            and snippet.get('liveBroadcastContent') == 'none' and snippet.get('channelId')
            and snippet['channelId'] != destination and snippet.get('channelTitle') and snippet.get('title'))


def verify_auto_source(youtube, meta, current, destination):
    source_id = current.get('source_id')
    if not source_id or source_id != meta['auto_source'] or not current.get('generated_short'):
        raise ValueError('The generated Short does not match its source.')
    rows = youtube.videos().list(part='snippet,status',id=source_id).execute().get('items',[])
    if not rows or not reusable_video(rows[0],destination):
        raise ValueError('Source no longer has a public Creative Commons license.')
    info = rows[0]['snippet']
    if not all(v in meta['description'] for v in (info['title'],info['channelTitle'],
               'https://www.youtube.com/watch?v='+source_id,'CC BY')):
        raise ValueError('Source credit changed. Automatic upload cancelled.')
    if any(v.get('source_id')==source_id and v.get('uploaded_id') for v in scan_library(STATE['backup_dir'])):
        raise ValueError('This source has already been published.')


def batch_upload_worker(folders, privacy, upload_type, schedule_start_local, interval_hours, publishing=None, details=None):
    row = pipelines.current()
    row.update({ "progress": 0.0, "status_text": f"Authenticating for {len(folders)} upload(s)..."})
    try:
        youtube = upload_service(publishing)
        check_roi_upload(youtube,folders,details)
        base_dt_utc = None
        if schedule_start_local:
            base_dt_utc = datetime.fromisoformat(schedule_start_local).astimezone(timezone.utc)

        successful = 0
        row['results'] = []
        for idx, folder in enumerate(folders, 1):
            try:
                meta = details[idx-1] if details else load_folder_metadata(folder)
                if 'file_signature' in meta:
                    current = load_folder_metadata(folder)
                    if not meta['file_signature'] or current.get('file_signature') != meta['file_signature']:
                        raise ValueError('Auto upload stopped. The selected video changed.')
                if meta.get('auto_source'):
                    verify_auto_source(youtube,meta,load_folder_metadata(folder),publishing['destination'])
                pub_utc = ""
                if base_dt_utc:
                    pub_dt = base_dt_utc + timedelta(hours=float(interval_hours) * (idx - 1))
                    pub_utc = pub_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
                uploaded = upload_one_video(
                    youtube, folder, meta["title"], meta["tags"], meta["description"],
                    privacy, meta.get("format",upload_type), pub_utc, idx, len(folders), publishing
                )
                successful += 1
                row['results'].append(dict(folder=folder, title=meta['title'], uploaded_id=uploaded,
                                           state='Scheduled' if pub_utc else 'Uploaded'))
            except Exception as item_err:
                row['results'].append(dict(folder=folder, title=os.path.basename(folder),
                                           state='Failed',error=media.explain(item_err)))
                pipelines.failure(f"Upload {idx}/{len(folders)} · {os.path.basename(folder)}",item_err)
                if 'uploadLimitExceeded' in media.explain(item_err):
                    for rest in folders[idx:]:
                        row['results'].append(dict(folder=rest,title=os.path.basename(rest),
                            state='Not sent',error='YouTube upload limit reached. Review again after 24 hours.'))
                    row.update(progress=100,status_text=f'YouTube upload limit · {successful} uploaded · {len(folders)-idx} not sent')
                    add_log('[LIMIT] '+row['status_text'])
                    return
        row["progress"] = 100.0
        row["status_text"] = f"Uploaded {successful} of {len(folders)} videos"
        add_log("[DONE] "+row["status_text"])
    except Exception as e:
        row["status_text"] = "Batch upload error"
        pipelines.failure("Upload",e)


@app.route("/api/status")
def api_status():
    state = pipelines.snapshot()
    try:
        state['free_bytes'] = shutil.disk_usage(state['backup_dir']).free
    except OSError:
        pass
    return jsonify(state)


@app.get('/api/outputs/<job_id>')
def job_outputs(job_id):
    with pipelines.lock:
        output = STATE.get('_outputs', {}).get(job_id)
    if output is None:
        return jsonify(error='Batch expired. Check the video library for saved files.'), 404
    return jsonify(output)


@app.route("/api/overview")
def api_overview():
    lib = scan_library(STATE["backup_dir"])
    shorts_cnt = sum(1 for x in lib if x["media_type"] == "short")
    videos_cnt = len(lib) - shorts_cnt
    return jsonify({
        "backup_dir": STATE["backup_dir"],
        "total_videos": videos_cnt,
        "total_shorts": shorts_cnt,
        "has_secrets": os.path.isfile(CLIENT_SECRETS_PATH),
        "analytics": has_analytics(),
        "has_token": os.path.isfile(TOKEN_PATH),
        "has_api_key": bool(youtube_api_key()),
    })


def is_youtube_url(url):
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return parsed.scheme in ("http", "https") and (
            host in ("youtube.com", "youtu.be", "youtube-nocookie.com")
            or host.endswith((".youtube.com", ".youtube-nocookie.com"))
        )
    except (ValueError, TypeError):
        return False


@app.before_request
def validate_upload():
    if request.path in ('/api/settings/reset_token','/api/settings/secrets','/api/connect','/api/analytics/connect','/api/channel/connect'):
        with _jobs:
            if STATE.get('_lanes',{}).get('upload'):
                return jsonify(error='Wait for queued uploads to finish before changing the signed-in account.'),409
    if request.path not in ("/api/upload", "/api/upload_batch") or request.method != "POST":
        return
    data = request.json or {}
    if not isinstance(data,dict) or any(not isinstance(data.get(k,''),str) for k in
            ('schedule_start','schedule_at','title','tags','description')):
        return jsonify(error='Check upload details and scheduling fields.'),400
    if (data.get("privacy", "unlisted") not in ("unlisted", "private", "public") or
            data.get("upload_type", "auto") not in ("auto", "short", "video")):
        return jsonify(error="Invalid visibility or upload format."), 400
    options = data.get("publishing", {})
    if (not isinstance(options,dict) or options.get('audience','default') not in ('default','kids','general')
            or options.get('category','22') not in ('1','2','10','15','17','19','20','22','23','24','25','26','27','28','29')
            or not isinstance(options.get('notify',True),bool)):
        return jsonify(error='Check category, audience and notification settings.'),400
    when = data.get("schedule_start" if request.path.endswith("_batch") else "schedule_at")
    if when:
        try:
            if datetime.fromisoformat(when).astimezone(timezone.utc) <= datetime.now(timezone.utc):
                raise ValueError()
            if not 0 < float(data.get("interval_hours", 24)) <= 8760:
                raise ValueError()
        except (ValueError, TypeError, OverflowError):
            return jsonify(error="Use a future date and a positive publication interval."), 400


@app.route("/api/channel_videos", methods=["POST"])
def api_channel_videos():
    url = (request.json or {}).get("url", "")
    url = url.strip() if isinstance(url,str) else ""
    if not is_youtube_url(url):
        return jsonify(error="Use a YouTube channel, playlist or video URL."), 400
    add_log(f"[FETCH] Scanning videos & shorts from: {url}")
    ydl_opts = {
        **media.runtime_options(),
        "extract_flat": "in_playlist",
        "quiet": True,
        "ignoreerrors": "only_download",
        "no_warnings": True,
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
        videos = []
        seen = set()
        if info:
            if info.get("entries"):
                flatten_entries(info["entries"], videos, seen)
            else:
                flatten_entries([info], videos, seen)
        s_cnt = sum(1 for v in videos if v["media_type"] == "short")
        v_cnt = len(videos) - s_cnt
        add_log(f"[FETCH] Found {v_cnt} Video(s) and {s_cnt} Short(s).")
        return jsonify({"videos": videos})
    except Exception as e:
        reason = media.explain(e)
        add_log(f"[ERROR] Fetch failed: {reason}")
        return jsonify({"error": reason}), 502


def start_job(kind, worker, args):
    result,code = pipelines.submit(kind,worker,args)
    if kind=='download' and code==200:
        result['root'] = args[1]
    return jsonify(result),code


def shorts_worker(root, sources, options):
    row = pipelines.current()
    ready = []
    def downloading(position,message):
        if position == completed_sources:
            percent = re.search(r'(\d+)%',message)
            fraction = .0015*int(percent[1]) if percent else 0
            row.update(progress=round(100*(position+fraction)/len(sources),1),
                       status_text=f'[{position+1}/{len(sources)}] Downloading footage')
        row['prefetch'] = f'Source {position+1}/{len(sources)} · {message}'
        add_log('[SOURCE] ' + row['prefetch'])
    def progress(message, fraction):
        row.update(progress=round(100*(index+fraction)/len(sources),1),
                   status_text=f'[{index+1}/{len(sources)}] {message}')
        add_log('[SHORTS] ' + row['status_text'])
    def clip_error(number,error):
        pipelines.failure(f'Source {index+1}, clip {number}',error)
    completed_sources = 0
    row.update(errors=0,status_text='Preparing footage')
    try:
        for index, source in enumerate(shorts.prepared_sources(root,sources,downloading)):
            if row.get('prefetch','').startswith(f'Source {index+1}/'):
                row['prefetch'] = ''
            try:
                if isinstance(source,Exception):
                    raise source
                for folder in shorts.process_source(root,source,options,progress,clip_error):
                    ready.append(folder)
                    pipelines.changed()
                    add_log(f'[READY] Source {index+1} · {os.path.basename(folder)}')
            except Exception as error:
                pipelines.failure(f'Source {index+1}',error)
            completed_sources = index+1
            row.update(progress=round(100*(index+1)/len(sources),1),status_text='Preparing next video')
    except Exception as error:
        pipelines.failure('Preparing footage',error)
    label = 'video' if options.get('format')=='video' else 'Short'
    message = f"{len(ready)} {label}{'' if len(ready)==1 else 's'} ready for review"
    if row['errors']:
        message += f" · {row['errors']} error(s)"
    add_log('[SHORTS] ' + message)
    row.update(progress=100, status_text=message, prefetch='',
               clips={'folders':ready, 'root':root, 'finished':time.time(), 'errors':row['errors']})


def valid_focus(focus):
    def number(n):
        return type(n) in (float,int) and 0 <= n <= 1e9 and math.isfinite(n)
    return (isinstance(focus,dict) and number(focus.get('time')) and
            ((focus.get('auto') is True and focus.get('point') is None) or
             (isinstance(focus.get('point'),list) and len(focus['point'])==2 and
              all(number(n) and n<=1 for n in focus['point']))))


_preview_slot = threading.BoundedSemaphore(1)


@app.post('/api/shorts/tracking-preview')
@app.post('/api/shorts/frame')
def subject_frame():
    body = request.json or {}
    folder = library_folder(body.get('folder'))
    if not folder:
        return jsonify(error='Select a video from this library.'),400
    try:
        meta = load_folder_metadata(folder)
        path = os.path.realpath(meta['video_file'])
        root = os.path.realpath(STATE['backup_dir'])
        if (not meta['video_file'] or meta.get('generated_clip') or not os.path.isfile(path)
                or os.path.commonpath([root,path]) != root):
            raise ValueError()
        duration, _ = shorts.inspect_media(path)
        start = float(body.get('time',0))
        if not 0 <= start <= duration-2:
            raise ValueError()
        if request.path.endswith('/tracking-preview'):
            point = body.get('point')
            if (body.get('format') not in ('short','video') or body.get('motion') not in ('smooth','action')
                    or (point is not None and not valid_focus(dict(point=point,time=start)))):
                return jsonify(error='Choose a valid format, motion and subject.'),400
            if not _preview_slot.acquire(blocking=False):
                return jsonify(error='Another tracking preview is running. Try again shortly.'),409
            try:
                return tracking_preview(path,start,min(6,duration-start),body['format'],body['motion'],point)
            except (subprocess.SubprocessError,shorts.tracking.cv.error,OSError,ValueError):
                return jsonify(error='Could not render this tracking preview. Try a different start time.'),400
            finally:
                _preview_slot.release()
        frame = subprocess.run(['ffmpeg','-nostdin','-v','error','-threads','2','-ss',str(start),
            '-i',path,'-map','0:v:0','-frames:v','1','-vf',
            framing.scale(960,540),'-f','image2pipe','-vcodec','mjpeg','-'],
            check=True,timeout=30,capture_output=True)
        if not frame.stdout:
            raise ValueError()
        return Response(frame.stdout,mimetype='image/jpeg',
                        headers={'Cache-Control':'no-store','X-Video-Duration':str(duration)})
    except (OSError,ValueError,TypeError,subprocess.SubprocessError,KeyError):
        return jsonify(error='Cannot preview this frame. Choose another original video or time.'),400


def tracking_preview(path,start,length,kind,mode,point):
    width,height = (270,480) if kind=='short' else (480,270)
    tracker = shorts.tracking
    route = tracker.track(tracker.sampled_frames(path,start,length),mode,point,width/height,detect_objects=True)
    with tempfile.TemporaryDirectory(prefix='ts-preview-') as tmp:
        graph = tracker.crop_graph(route,Path(tmp),width,height)
        output = Path(tmp)/'preview.mp4'
        subprocess.run(['ffmpeg','-nostdin','-v','error','-threads','2','-ss',str(start),'-i',path,
                        '-t',str(length),'-filter_complex_threads','2','-filter_complex',graph,
                        '-map','[v]','-an','-r','24','-c:v','libx264','-threads','2','-preset','ultrafast',
                        '-pix_fmt','yuv420p','-movflags','+faststart',str(output)],
                       cwd=tmp,check=True,capture_output=True,timeout=45)
        framing.verify(output,kind,(width,height))
        return Response(output.read_bytes(),mimetype='video/mp4',
                        headers={'Cache-Control':'no-store','X-Composition':route.summary()['composition']})


@app.post('/api/shorts')
def create_shorts():
    body = request.json or {}
    sources = body.get('sources')
    if not isinstance(sources, list) or not 1 <= len(sources) <= 10 or body.get('rights') is not True:
        return jsonify(error='Choose 1–10 sources and confirm permission to edit them.'), 400
    if body.get('format','short') not in ('short','video') or body.get('quality',720) not in (720,1080):
        return jsonify(error='Select 9:16 or 16:9 and a supported resolution.'),400
    if body.get('cuts','scene') not in ('scene','timed'):
        return jsonify(error='Choose scene cuts or a fixed duration.'),400
    if type(body.get('count')) is not int or body.get('seconds') not in (15,30,45,60) or body.get('count') not in (1,2,3,4,5) or body.get('layout') not in ('fit','crop','track') or body.get('motion','smooth') not in ('smooth','action'):
        return jsonify(error='Choose a supported duration, clip count and frame layout.'), 400
    root = os.path.realpath(STATE['backup_dir'])
    prepared = []
    originals = None
    for item in sources:
        if (not isinstance(item,dict) or not isinstance(item.get('keywords',[]),list)
                or not isinstance(item.get('folder',''),str)):
            return jsonify(error='Invalid selection.'), 400
        source = {'order':len(prepared), 'keyword': str(item.get('keyword') or '').strip()[:100],
                  'keywords': [t[:60] for t in (item.get('keywords') or [])[:8] if isinstance(t,str)]}
        focus = item.get('focus')
        if focus is not None:
            if not item.get('folder') or body['layout'] != 'track' or not valid_focus(focus):
                return jsonify(error='Choose a point on a local video for subject tracking.'),400
            source['focus'] = focus
        if item.get('folder'):
            folder = os.path.realpath(item['folder'])
            if os.path.commonpath([root,folder]) != root:
                return jsonify(error='Choose a video from the current library.'), 400
            meta = load_folder_metadata(folder, include_chapters=True)
            path = os.path.realpath(meta['video_file'])
            if not meta['video_file'] or os.path.commonpath([root,path]) != root or meta.get('generated_clip'):
                return jsonify(error='Select original local footage.'), 400
            source.update(path=path, title=meta['title'], id=meta.get('video_id'),
                          tags=meta['tags'].split(','), chapters=meta.get('chapters',[]))
        elif re.fullmatch(r'[a-zA-Z0-9_-]{11}', str(item.get('id',''))):
            source['id'] = str(item['id'])
            if originals is None:
                originals = {v['video_id']:v for v in scan_library(root)
                             if v.get('video_id') and not v.get('generated_clip')}
            local = originals.get(source['id'])
            if local:
                meta = load_folder_metadata(local['folder'], include_chapters=True)
                source.update(path=meta['video_file'],title=meta['title'],tags=meta['tags'].split(','),
                              chapters=meta.get('chapters',[]))
        else:
            return jsonify(error='Invalid selected video.'), 400
        prepared.append(source)
    body['batch'] = time.time()
    return start_job('shorts',shorts_worker,(root,prepared,body))


@app.get('/api/shorts/preview')
def preview_short():
    try:
        folder, data = shorts.clip_folder(STATE['backup_dir'],request.args.get('folder',''))
        return send_file(folder/shorts.filename(data),conditional=True,as_attachment=request.args.get('save')=='1',
                         download_name=('Video-' if data.get('format')=='video' else 'Short-')+folder.name+'.mp4')
    except (OSError, ValueError):
        return Response(status=404)


@app.post('/api/shorts/metadata')
def update_short():
    body = request.json or {}
    title = (body.get('title') or '').strip()
    desc = (body.get('description') or '').strip()
    tags = (body.get('tags') or '').strip()
    if not 1 <= len(title) <= 100 or len(desc)>5000 or len(tags)>480 or len(tags.split(','))>30:
        return jsonify(error='Use a title up to 100 characters, 5,000 description characters and up to 30 tags within 480 characters.'),400
    try:
        with _jobs:
            if pipelines.reserved(body.get('folder','')):
                return jsonify(error='Wait until the current upload finishes.'),409
            folder,data = shorts.clip_folder(STATE['backup_dir'],body.get('folder',''))
            data.update(title=title,description=desc,tags=[t.strip() for t in tags.split(',') if t.strip()])
            shorts.save_metadata(folder,data)
            return jsonify(load_folder_metadata(str(folder)))
    except (OSError,ValueError):
        return jsonify(error='Could not save the selected clip.'),400


@app.route("/api/download_selected", methods=["POST"])
def api_download_selected():
    d = request.json or {}
    urls = d.get("urls") or []
    output_dir = d.get("output_dir", STATE["backup_dir"])
    output_dir = output_dir.strip() if isinstance(output_dir,str) else ''
    if not output_dir or not isinstance(urls,list) or not urls or not all(isinstance(url,str) and is_youtube_url(url) and archive.video_id(url) for url in urls):
        return jsonify(error="Use one direct YouTube video or Short link per line and choose a save folder."), 400
    output_dir = os.path.realpath(os.path.expanduser(output_dir))
    ids = dict.fromkeys(archive.video_id(url) for url in urls)
    urls = ['https://www.youtube.com/watch?v='+key for key in ids]
    return start_job('download', download_selected_worker, (urls, output_dir, d.get("thumb", True), d.get("subs", True), d.get("json", True), d.get("comments", False), d.get("reuse",True)))


@app.post('/api/library/import')
def import_video():
    # Stream the raw file directly to the library, avoiding a second multipart copy.
    name = Path(request.args.get('name','')).name
    ext = Path(name).suffix.lower()
    size = request.content_length
    if not size or ext not in VIDEO_EXTS:
        return jsonify(error='Choose a non-empty MP4, MOV, MKV, AVI, FLV or WebM file.'),400
    with _jobs:
        root = Path(STATE['backup_dir']).resolve()
        STATE['_imports'] = STATE.get('_imports',0)+1
    try:
        root.mkdir(parents=True,exist_ok=True)
        shorts.reserve(root,size+300_000_000)
        request.max_content_length = size
        parent = root/'Imported'
        if parent.is_symlink():
            raise ValueError('Choose a local library folder.')
        parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.work-',dir=parent) as tmp:
            stage = Path(tmp)/'video'
            stage.mkdir()
            path = stage/('original'+ext)
            with path.open('xb') as out:
                shutil.copyfileobj(request.stream,out,1024*1024)
            if path.stat().st_size != size:
                raise ValueError('Transfer interrupted. Import the entire file again.')
            duration,_ = shorts.inspect_media(path)
            probe = probe_video_info(str(path))
            if not probe['width']:
                raise ValueError('No readable video track.')
            title = re.sub(r'[<>\x00-\x1f]', ' ', Path(name).stem).strip()[:100] or 'Imported video'
            width,height = framing.display_size(probe)
            info = dict(title=title,width=width,height=height,duration_string=str(timedelta(seconds=int(duration))))
            (stage/'original.info.json').write_text(json.dumps(info),encoding='utf-8')
            folder = parent/(datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:10])
            stage.rename(folder)
        add_log('[IMPORTED] '+title)
        pipelines.changed()
        return jsonify(load_folder_metadata(str(folder)))
    except (OSError,ValueError,subprocess.SubprocessError,KeyError) as error:
        reason = media.explain(error)
        add_log('[IMPORT ERROR] '+reason)
        return jsonify(error=reason),400
    finally:
        with _jobs:
            STATE['_imports'] -= 1


@app.get('/api/library/incomplete')
def incomplete_downloads():
    """Report legacy metadata-only folders separately. Never remove or merge them."""
    root = Path(STATE['backup_dir'])
    incomplete = []
    for folder,children,names in os.walk(root):
        children[:] = [name for name in children if not name.startswith('.work-')]
        if any(name.lower().endswith(VIDEO_EXTS) for name in names):
            continue
        if any(name.endswith(('.description','.info.json','.part')) for name in names):
            match = re.search(r'\[([a-zA-Z0-9_-]{11})\]',Path(folder).name)
            incomplete.append(dict(folder=folder,id=match[1] if match else None))
    return jsonify(items=incomplete)


@app.get("/api/library")
def api_library():
    # Reading never changes which folder the app works in; switching is a POST.
    return jsonify(scan_library(STATE["backup_dir"]))


@app.post("/api/library")
def api_switch_library():
    root = (request.json or {}).get("dir")
    if not isinstance(root, str) or not root.strip() or not os.path.isdir(root.strip()):
        return jsonify(error="This library folder does not exist."), 400
    root = os.path.realpath(root.strip())
    with _jobs:
        if (STATE['busy'] or STATE.get('_imports')) and root != os.path.realpath(STATE['backup_dir']):
            return jsonify(error='Wait until processing finishes before switching libraries.'), 409
        STATE["backup_dir"] = root
    return jsonify(scan_library(root))


@app.route("/api/thumb")
def api_thumb():
    path = request.args.get("path", "")
    root = os.path.realpath(STATE["backup_dir"])
    path = os.path.realpath(path)
    if (path.lower().endswith(THUMB_EXTS) and os.path.isfile(path)
            and os.path.commonpath([root, path]) == root):
        return send_file(path)
    return Response(status=404)


def deletable_folder(folder):
    """A library item folder eligible for deletion, or None.

    Only a folder that holds a video itself qualifies: never the library root,
    something outside it, or a folder that still contains other videos below it.
    """
    path = library_folder(folder)
    root = os.path.realpath(STATE["backup_dir"])
    if not path or path == root or os.path.islink(folder.strip().rstrip(os.sep)):
        return None
    try:
        names = os.listdir(path)
    except OSError:
        return None
    # The UI represents one item per directory. Never move mixed folders as one video.
    if any(not os.path.isfile(os.path.join(path,n)) or os.path.islink(os.path.join(path,n))
           for n in names):
        return None
    videos = [n for n in names if n.lower().endswith(VIDEO_EXTS)]
    originals = [n for n in videos if not n.endswith(('_short_ready.mp4','_video_ready.mp4','_youtube_ready.mp4'))]
    if len(originals) != 1:
        return None
    stem = os.path.splitext(originals[0])[0]
    allowed = {originals[0], 'metadata.txt', stem+'.info.json', stem+'.description'}
    if stem in ('short','video') and shorts.MANIFEST in names:
        allowed.update(('cover.jpg',shorts.MANIFEST))
    if archive.MANIFEST in names:
        details = archive.read(Path(path)/archive.MANIFEST)
        if details.get('schema')=='tubescope.archive.1' and details.get('video_file')==originals[0]:
            allowed.update((archive.MANIFEST,'description.txt','tags.txt','cover.jpg'))
    if archive.RECEIPT in names and archive.uploaded(Path(path)/originals[0]):
        allowed.add(archive.RECEIPT)
    allowed.update(stem + suffix for suffix in THUMB_EXTS)
    allowed.update(stem + '_' + kind + '_ready.mp4' for kind in ('short','video','youtube'))
    for n in names:
        if n not in allowed and not re.fullmatch(re.escape(stem)+r'\.[\w.-]+\.(vtt|srt|ass|lrc|ttml|srv[123]|json3)',n):
            return None
    return path


def move_to_trash(path):
    # The desktop Trash keeps files restorable; nothing is deleted permanently.
    result = subprocess.run(["gio", "trash", "--", path], capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise OSError(result.stderr.strip() or "Could not move to Trash")


@app.post("/api/delete_media")
@app.post("/api/trash")
def api_trash():
    # Legacy clients that still promise recovery must never trigger permanent deletion.
    permanent=request.path=='/api/delete_media'
    body=request.get_json(silent=True)
    if not isinstance(body,dict) or (permanent and body.get('permanent') is not True):
        return jsonify(error='Confirm permanent deletion first.'),400
    folders=body.get('folders')
    if not isinstance(folders, list) or not 1 <= len(folders) <= 500:
        return jsonify(error="Choose up to 500 videos or clips to delete."), 400
    paths = [deletable_folder(f) if isinstance(f, str) else None for f in folders]
    if not all(paths):
        return jsonify(error="Choose a single-video subfolder in the current library. Shared folders, links and unrelated files are protected."), 400
    with _jobs:
        if STATE["busy"] or STATE.get("_imports"):
            return jsonify(error="Wait until the current transfer or clip job finishes."), 409
        removed, failed = [], []
        for path in dict.fromkeys(paths):
            try:
                if permanent:
                    # Never recurse. Refuse a changed library, extra files or nested folders.
                    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
                    try:
                        names=os.listdir(fd)
                        if (deletable_folder(path)!=path or not os.path.samestat(os.fstat(fd),os.stat(path))
                                or set(names)!=set(os.listdir(fd))):
                            raise OSError('Library contents changed. Review your selection again.')
                        for name in names:
                            os.unlink(name,dir_fd=fd)
                        os.rmdir(path)
                    finally:
                        os.close(fd)
                else:
                    move_to_trash(path)
                removed.append(path)
            except (OSError, subprocess.SubprocessError) as error:
                failed.append(os.path.basename(path))
                add_log(f"[ERROR] Could not delete {os.path.basename(path)}: {str(error)[:160]}")
        if removed:
            pipelines.changed()
            if 'clips' in STATE:
                STATE['clips']['folders'] = [folder for folder in STATE['clips']['folders'] if folder not in removed]
            message=(f'Permanently deleted {len(removed)} local item(s)' if permanent
                     else f'Moved {len(removed)} item(s) to the Trash')
            STATE.update(status_text=message,progress=100)
            add_log('[DELETE] '+message)
    if not removed:
        return jsonify(error="Deletion failed. Check Activity for details."), 500
    if permanent:
        return jsonify(deleted=removed,failed=failed)
    return jsonify(trashed=removed,failed=failed)


@app.post("/api/activity/clear")
def clear_activity():
    with _jobs:
        STATE.pop("completed",None)
        STATE["logs"] = ["[SYSTEM] Activity log cleared."]
    return jsonify(ok=True)


def library_folder(folder):
    """Return the real path of a folder inside the current library, else None."""
    if not isinstance(folder, str) or not folder.strip():
        return None
    root = os.path.realpath(STATE["backup_dir"])
    path = os.path.realpath(folder.strip())
    if not os.path.isdir(path) or os.path.commonpath([root, path]) != root:
        return None
    return path


OUTSIDE_LIBRARY = "Choose a video folder inside the current library. To use another folder, load it in Video library first."


@app.route("/api/upload", methods=["POST"])
def api_upload():
    d = request.json or {}
    folder = library_folder(d.get("folder"))
    title = d.get("title", "").strip()
    if not folder:
        return jsonify(error=OUTSIDE_LIBRARY), 400
    if any(c in title+(d.get('description') or '') for c in '<>'):
        return jsonify(error='Remove angle brackets from the title and description.'),400
    if not title or len(title) > 100:
        return jsonify(error="Enter a title of up to 100 characters."), 400
    return start_job('upload', single_upload_worker, (
            folder, title, d.get("tags", ""), d.get("description", ""),
            d.get("privacy", "unlisted"), d.get("upload_type", "auto"), d.get("schedule_at", "").strip(), d.get("publishing")
        ))


@app.route("/api/upload_batch", methods=["POST"])
def api_upload_batch():
    d = request.json or {}
    folders = d.get('folders')
    if not isinstance(folders, list) or not folders:
        return jsonify(error='Select distinct, available video folders for every upload.'), 400
    folders = [library_folder(f) for f in folders]
    if not all(folders):
        return jsonify(error=OUTSIDE_LIBRARY), 400
    if len(set(folders)) != len(folders):
        return jsonify(error='Select distinct, available video folders for every upload.'), 400
    details = d.get('details')
    if details is not None:
        if not isinstance(details,list) or len(details)!=len(folders):
            return jsonify(error='Review all videos before submitting the batch.'),400
        for index,(row,folder) in enumerate(zip(details,folders),1):
            if (not isinstance(row,dict) or row.get('folder')!=folder
                    or not all(isinstance(row.get(k),str) for k in ('title','tags','description'))
                    or not 1<=len(row['title'].strip())<=100 or any(c in row['title']+row['description'] for c in '<>')
                    or len(row['description'].encode())>5000 or len(row['tags'])>500
                    or ('roi_id' in row and (not isinstance(row['roi_id'],str) or not roi.VIDEO.fullmatch(row['roi_id'])))
                    or row.get('format') not in ('short','video')):
                return jsonify(error=f'Check the format, title, description and tags for video {index}.'),400
    return start_job('upload', batch_upload_worker, (
            folders, d.get("privacy", "unlisted"), d.get("upload_type", "auto"),
            d.get("schedule_start", "").strip(), d.get("interval_hours", 24), d.get("publishing"), details
        ))


@app.route("/api/settings/secrets", methods=["POST"])
def api_upload_secrets():
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded."}), 400
    try:
        data = json.load(request.files["file"])
        client = data["installed"]
        if not (client["client_id"] and client["client_secret"]
                and client["auth_uri"] == "https://accounts.google.com/o/oauth2/auth"
                and client["token_uri"] == "https://oauth2.googleapis.com/token"):
            raise ValueError()
    except (KeyError, TypeError, ValueError):
        return jsonify(error="Choose a Google desktop OAuth client JSON file."), 400
    write_private(CLIENT_SECRETS_PATH, json.dumps(data))
    add_log("[SETTINGS] Saved client_secret.json")
    return jsonify({"ok": True})


@app.route("/api/settings/reset_token", methods=["POST"])
def api_reset_token():
    with _oauth_lock:
        if os.path.exists(TOKEN_PATH):
            os.remove(TOKEN_PATH)
    monitor.reset()
    if not os.path.exists(TOKEN_PATH):
        add_log("[SETTINGS] Cleared saved OAuth login.")
    return jsonify({"ok": True})


@app.post("/api/connect")
def connect():
    if not GOOGLE_API_AVAILABLE:
        return jsonify(error="Google sign-in packages are missing. Run: venv/bin/python -m pip install -r requirements.txt"), 500
    if not os.path.exists(TOKEN_PATH) and not os.path.exists(CLIENT_SECRETS_PATH):
        # A new user must save their own Google key file before Google can open.
        return jsonify(error="First add your Google key file: under Google desktop OAuth client below, choose the "
                             "Desktop app JSON you downloaded from Google Cloud and click Save client. "
                             "Then click Connect YouTube again. See README Step 5."), 400
    try:
        account = get_youtube_service().channels().list(part="snippet", mine=True).execute()
        return jsonify(channel=account["items"][0]["snippet"]["title"])
    except Exception:
        return jsonify(error="Could not verify the channel. Check your desktop OAuth client and Google login."), 502


def has_analytics():
    return has_scope(ANALYTICS_SCOPE)


def has_scope(scope):
    try:
        with open(TOKEN_PATH, encoding='utf-8') as handle:
            return scope in json.load(handle).get('scopes', [])
    except (OSError, ValueError, TypeError):
        return False


@app.post('/api/channel/connect')
@app.post('/api/analytics/connect')
def enable_analytics():
    if not GOOGLE_API_AVAILABLE or not os.path.exists(CLIENT_SECRETS_PATH):
        return jsonify(error='Configure a desktop OAuth client in Settings first.'), 400
    try:
        with _oauth_lock:
            previous = None
            if os.path.exists(TOKEN_PATH):
                old = build('youtube', 'v3', credentials=youtube_credentials(False))
                previous = old.channels().list(part='id', mine=True).execute()['items'][0]['id']
            requested=MANAGE_SCOPE if request.path=='/api/channel/connect' else ANALYTICS_SCOPE
            scopes = SCOPES + [s for s in (MANAGE_SCOPE,ANALYTICS_SCOPE) if s==requested or has_scope(s)]
            flow = InstalledAppFlow.from_client_secrets_file(CLIENT_SECRETS_PATH, scopes)
            creds = flow.run_local_server(port=0, prompt='consent', timeout_seconds=180,
                                          open_browser=True, bind_addr='127.0.0.1')
            if not creds.refresh_token or not set(scopes).issubset(creds.granted_scopes or creds.scopes or []):
                return jsonify(error='Grant the requested permissions to keep the existing upload connection.'), 403
            yt = build('youtube', 'v3', credentials=creds)
            channel = yt.channels().list(part='snippet', mine=True).execute()['items'][0]
            if previous and previous != channel['id']:
                return jsonify(error='Select the currently connected channel. Your previous login is unchanged.'), 409
            write_private(TOKEN_PATH, creds.to_json())
            return jsonify(channel=channel['snippet']['title'])
    except Exception:
        return jsonify(error='Google consent did not finish. Check your OAuth client and retry.'), 502


def backup_new_uploads(ids):
    with _jobs:
        root=STATE['backup_dir']
        shorts.reserve(root,1_000_000_000)
        urls=['https://www.youtube.com/watch?v='+key for key in ids]
        result,code=pipelines.submit('download',download_selected_worker,(urls,root,True,True,True,False,True))
        if code!=200:
            raise ValueError(result['error'])
        add_log(f'[MONITOR] Queued backups for {len(ids)} newly public recording(s).')


monitor=channel.Monitor(lambda:channel.read_channel(get_youtube_service(interactive=False)),backup_new_uploads)


def roi_service():
    key=youtube_api_key()
    if key:
        return build('youtube','v3',developerKey=key)
    return get_youtube_service(interactive=False)


watchlist=roi.Watchlist(Path(APP_DIR)/'.roi-watch.json',roi_service)
roi_drafts=roi.Drafts(Path(APP_DIR)/'.roi-drafts.json')


def roi_source(yt,event):
    source,vid,since=event
    with watchlist.lock:
        if not since or since!=watchlist.auto_since or source not in watchlist.channels:
            raise ValueError('Automation stopped or channel removed.')
    rows=yt.videos().list(part='snippet,status',id=vid).execute().get('items',[])
    if not rows or not reusable_video(rows[0],AUTO_CHANNEL_ID) or rows[0]['snippet']['channelId']!=source:
        raise ValueError('No eligible public CC BY video. Skipped.')
    item=rows[0]
    published=datetime.fromisoformat(item['snippet']['publishedAt'].replace('Z','+00:00')).timestamp()
    if item['id']!=vid or published<since:
        raise ValueError('Source predates automation or ID changed.')
    return item


def roi_job(kind,worker,args):
    job,code=pipelines.submit(kind,worker,args)
    if code!=200:
        raise ValueError(job['error'])
    while True:
        with pipelines.lock:
            result=STATE.get('_outputs',{}).get(job['id'])
            if result is not None:
                if result['errors']:
                    raise ValueError(result['message'] or kind+' failed')
                return result
            if not any(row['id']==job['id'] for row,_,_ in STATE.get('_lanes',{}).get(kind,())):
                raise ValueError('Job result unavailable. Check Activity.')
        time.sleep(1)


def roi_publish(event):
    source,vid,since=event
    if not AUTO_CHANNEL_ID:
        raise ValueError('Set auto_upload_channel in tubescope.config.json, then restart TubeScope.')
    item=roi_source(roi_service(),event)
    root=STATE['backup_dir']
    shorts.reserve(root,1_000_000_000)
    if any(v.get('uploaded_id') and vid in (v.get('video_id'),v.get('source_id')) for v in scan_library(root)):
        raise ValueError('Already uploaded.')
    result=roi_job('download',download_selected_worker,(['https://youtu.be/'+vid],root,True,False,True,False,True))
    folder,=result['folders']
    meta=load_folder_metadata(folder)
    if meta.get('video_id')!=vid or meta.get('uploaded_id') or meta.get('generated_clip'):
        raise ValueError('Expected an unpublished original.')
    draft=roi.draft(item,'',dict(id=AUTO_CHANNEL_ID,title=AUTO_CHANNEL_NAME))
    name=draft['title']
    if len(name)>88:
        name=(name[:87].rsplit(' ',1)[0] or name[:87])+'…'
    description=draft['credit']+'\n\n'+item['snippet'].get('description','')
    entry=dict(title=name+' | '+AUTO_CHANNEL_NAME,description=description,tags=AUTO_CHANNEL_NAME+', '+draft['tags'],
               file_signature=meta['file_signature'],format=meta['media_type'])
    options=dict(destination=AUTO_CHANNEL_ID,category=item['snippet'].get('categoryId','22'),
                 audience='default',notify=False,roi_event=event)
    result=roi_job('upload',batch_upload_worker,([folder],'public','auto','',0,options,[entry]))
    for uploaded in result['uploaded']:
        status=roi_service().videos().list(part='status',id=uploaded).execute()['items'][0]['status']
        add_log('[ROI] '+status['privacyStatus']+' https://youtu.be/'+uploaded)


def roi_dispatch():
    while True:
        event=roi_events.get()
        try:
            roi_publish(event)
        except Exception as exc:
            add_log('[ROI] '+event[1]+' · '+media.explain(exc))
        finally:
            roi_events.task_done()


from queue import Queue
roi_events=Queue()
watchlist.on_new=lambda *event: roi_events.put(event)


@app.route('/api/roi',methods=['GET','POST'])
def roi_channels():
    try:
        if request.method=='POST':
            body=request.get_json(silent=True)
            if not isinstance(body,dict):
                raise ValueError('Check the watchlist action.')
            if body.get('action')=='remove':
                from werkzeug.security import check_password_hash
                secret=Path(APP_DIR)/'.roi-removal.hash'
                password=body.get('password')
                if not secret.is_file():
                    return jsonify(error='ROI removal password is not configured.'),403
                if (not isinstance(password,str) or not 1<=len(password)<=256 or
                        not check_password_hash(secret.read_text().strip(),password)):
                    return jsonify(error='Incorrect password. Monitoring is still active.'),403
            watchlist.change(body)
        watchlist.start()
        response=jsonify(**{('monitor_error' if k=='error' else k):v for k,v in watchlist.state().items()},drafts=list(roi_drafts.read().values()))
        response.headers['Cache-Control']='no-store'
        return response
    except ValueError as error:
        return jsonify(error=str(error)),400
    except Exception as error:
        return jsonify(error=media.explain(error)),502


@app.post('/api/roi/history')
def roi_history():
    body=request.get_json(silent=True)
    if not isinstance(body,dict):
        return jsonify(error='Select a channel and format.'),400
    key,kind,token=(body.get(k) for k in ('id','kind','token'))
    if (not isinstance(key,str) or not isinstance(kind,str) or kind not in roi.FEEDS
            or not isinstance(token,str) or not 0<len(token)<=2048
            or not any(c['id']==key for c in watchlist.state()['channels'])):
        return jsonify(error='Refresh ROI and choose a monitored channel.'),400
    try:
        return jsonify(roi.history(roi_service(),key,kind,token))
    except Exception as exc:
        return jsonify(error=media.explain(exc)),502


@app.post('/api/roi/draft')
def roi_prepare():
    body=request.get_json(silent=True)
    if not isinstance(body,dict) or not isinstance(body.get('id'),str) or not roi.VIDEO.fullmatch(body['id']):
        return jsonify(error='Select a monitored video.'),400
    key=body['id']
    try:
        if body.get('remove') is True:
            roi_drafts.update(key)
            return jsonify(ok=True)
        if body.get('rights') is not True:
            raise ValueError('Confirm permission to download and reuse the video and its audio.')
        source=next((c for c in watchlist.state()['channels'] if c['id']==body.get('channel_id') or any(v['video_id']==key for v in c['items'])),None)
        if not source:
            raise ValueError('Refresh ROI and choose a public recording.')
        yt=get_youtube_service(interactive=False)
        owner=yt.channels().list(part='snippet',mine=True).execute()['items'][0]
        dest=dict(id=owner['id'],title=owner['snippet']['title'],handle=owner['snippet'].get('customUrl',''))
        videos=yt.videos().list(part='snippet,status',id=key).execute().get('items',[])
        if (not videos or videos[0]['snippet']['channelId']!=source['id']
                or videos[0]['status']['privacyStatus']!='public'
                or videos[0]['snippet'].get('liveBroadcastContent','none')!='none'):
            raise ValueError('This source is no longer a completed public recording.')
        item=roi.draft(videos[0],source['handle'],dest,body.get('brand') is True)
        root=STATE['backup_dir']
        job,code=pipelines.submit('download',download_selected_worker,
                                  (['https://youtu.be/'+key],root,True,False,True,False,True))
        if code!=200:
            return jsonify(job),code
        item['job']=job['id']
        roi_drafts.update(key,item)
        return jsonify(draft=item,position=job['position'])
    except ValueError as error:
        return jsonify(error=str(error)),400
    except Exception as error:
        return jsonify(error=media.explain(error)),502


def check_roi_upload(youtube,folders,details):
    """Bind reviewed watchlist drafts to the verified channel, source and credit."""
    if not details or not any(v.get('roi_id') for v in details):
        return
    account=youtube.channels().list(part='id',mine=True).execute()['items'][0]['id']
    drafts=roi_drafts.read()
    for folder,entry in zip(folders,details):
        if not entry.get('roi_id'):
            continue
        video_id=entry['roi_id']
        original=drafts.get(video_id)
        if not original or account!=original['account'] or load_folder_metadata(folder).get('video_id')!=video_id:
            raise ValueError('The channel, source or draft changed. Review the ROI draft again.')
        if original['credit'] and original['credit'] not in entry['description']:
            raise ValueError('Keep the Creative Commons credit in the description.')


@app.route('/api/channel/monitor', methods=['GET','POST'])
def channel_monitor():
    connected=os.path.isfile(TOKEN_PATH) and GOOGLE_API_AVAILABLE
    if not connected:
        return jsonify(connected=False)
    options=request.get_json(silent=True) if request.method=='POST' else {}
    if not isinstance(options,dict):
        return jsonify(error='Check monitoring preferences.'),400
    try:
        if options.get('backup') is True:
            if options.get('rights') is not True:
                raise ValueError('Confirm permission to archive your new public uploads.')
            if options.get('channel')!=(monitor.state()['data'] or {}).get('account',{}).get('id'):
                raise ValueError('Refresh the channel and review the backup settings.')
        monitor.configure(options.get('minutes'),options.get('backup'),options.get('refresh') is True)
    except ValueError as error:
        return jsonify(error=str(error)),400
    response=jsonify(**monitor.state(),connected=True,can_edit=has_scope(MANAGE_SCOPE))
    response.headers['Cache-Control']='no-store'
    return response


@app.route('/api/channel/video',methods=['GET','POST'])
def manage_video():
    writing=request.method=='POST'
    body=request.get_json(silent=True) if writing else request.args
    if (not isinstance(body,dict) or not isinstance(body.get('channel'),str)
            or not isinstance(body.get('id'),str) or not re.fullmatch('[A-Za-z0-9_-]{11}',body['id'])):
        return jsonify(error='Select a video from My channel.'),400
    if writing and (body.get('confirm') is not True or not has_scope(MANAGE_SCOPE)):
        return jsonify(error='Connect video management and confirm the changes first.'),403
    try:
        yt=get_youtube_service(interactive=False)
        if writing:
            video_id=channel.update_video(yt,body)
            monitor.configure(refresh=True)
            add_log('[CHANNEL] Updated title, description or tags for '+video_id)
            return jsonify(ok=True,id=video_id)
        response=jsonify(channel.editable(yt,body['channel'],body['id']))
        response.headers['Cache-Control']='no-store'
        return response
    except ValueError as error:
        return jsonify(error=str(error)),409
    except Exception as error:
        return jsonify(error=media.explain(error)),502


@app.get('/api/analytics')
def channel_analytics():
    days = request.args.get('days', 28, type=int)
    video = request.args.get('video', '')
    if days not in (1, 7, 28, 30, 90, 365) or (video and not re.fullmatch('[A-Za-z0-9_-]{11}', video)):
        return jsonify(error='Choose a valid video and reporting period.'), 400
    if not has_analytics():
        return jsonify(error='Connect read-only YouTube Analytics to see subscriber and traffic reports.'), 401
    try:
        with _oauth_lock:
            credentials = youtube_credentials(False)
        result = analyze(build('youtubeAnalytics', 'v2', credentials=credentials),
                         build('youtube', 'v3', credentials=credentials), days, video)
        response = jsonify(result)
        response.headers['Cache-Control'] = 'no-store'
        return response
    except Exception:
        return jsonify(error='YouTube Analytics could not return this report. Check API enablement and channel access in Settings.'), 502


_samples = {}
_samples_lock = threading.Lock()


def observed_pace(video_id, views, now):
    """Measure the change since a real observation at least five minutes ago."""
    if views is None:
        return {}
    with _samples_lock:
        if len(_samples) >= 3000 and video_id not in _samples:
            _samples.pop(next(iter(_samples)))
        history = _samples.setdefault(video_id, deque(maxlen=15))
        while history and now - history[0][0] > 86400:
            history.popleft()
        if history and views < history[-1][1]:
            history.clear()
        if not history or now - history[-1][0] >= 300:
            history.append((now, views))
        # Aim for one hour but allow shorter intervals while building history.
        candidates = [(t, n) for t, n in history if 300 <= now - t <= 86400]
        if not candidates:
            return {}
        start, initial = min(candidates, key=lambda pair: abs(now - pair[0] - 3600))
        return dict(recent_vph=round((views - initial) * 3600 / (now - start)),
                    gained=views - initial, measured_seconds=now - start)


def youtube_duration(value):
    match = re.fullmatch(r'P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?', value or '')
    if not match:
        return ''
    days, hours, minutes, seconds = (int(n or 0) for n in match.groups())
    hours += 24 * days
    return f'{hours}:{minutes:02}:{seconds:02}' if hours else f'{minutes}:{seconds:02}'


_rec_formats = {}
_rec_format_lock = threading.Lock()


def recommendation_formats(yt, rows, now):
    """Bound playlist lookups per topic. A short runtime alone proves no format."""
    remaining = 4
    checked = {}
    for row in rows:
        duration = row.get("duration")
        if row.get("broadcast") != "none" or not duration:
            continue
        seconds = 0
        for part in duration.split(":"):
            seconds = seconds * 60 + int(part)
        if seconds > 180:
            row["media_type"] = "video"
            continue
        channel_id = row.get("channel_id")
        if not channel_id or not channel_id.startswith("UC"):
            continue
        if channel_id not in checked:
            with _rec_format_lock:
                stamp, ids = _rec_formats.get(channel_id, (0, None))
            if now - stamp >= 1800 or not stamp:
                if not remaining:
                    continue
                remaining -= 1
                try:
                    result = yt.playlistItems().list(part="contentDetails",
                        playlistId=roi.FEEDS['short'] + channel_id[2:], maxResults=50).execute()
                    ids = {item['contentDetails']['videoId'] for item in result.get('items', [])}
                except Exception:
                    ids = None
                with _rec_format_lock:
                    if len(_rec_formats) >= 500:
                        _rec_formats.pop(next(iter(_rec_formats)))
                    _rec_formats[channel_id] = (now, ids)
            checked[channel_id] = ids
        if row["video_id"] in (checked[channel_id] or ()):
            row["media_type"] = "short"


@app.get("/api/youtube")
def youtube_research():
    """Explicit reads only. Reuse existing OAuth or a server-side public API key."""
    query = request.args.get("q", "").strip()[:150]
    mine = request.args.get("mine") == "1"
    source_feed = request.args.get("sources") == "1"
    newest = request.args.get("sort") == "date"
    token = request.args.get("page", "")
    if len(token)>1024 or (token and not re.fullmatch(r'[a-zA-Z0-9_+./=-]+',token)):
        return jsonify(error="Invalid page. Refresh the video list."),400
    paging = {"pageToken":token} if token else {}
    next_token = None
    key = youtube_api_key()
    geo = region()
    days = request.args.get("days", 7, type=int)
    window = request.args.get("window")
    spans = {"1h": 1, "1d": 24, "7d": 168, "1m": 720, "1y": 8760}
    if window is not None and window not in spans:
        return jsonify(error="Unsupported video search window."), 400
    if days not in (1, 7, 30):
        return jsonify(error="Select a one, seven or thirty day search."), 400
    account = None
    if not GOOGLE_API_AVAILABLE or (not os.path.exists(TOKEN_PATH) and (mine or not key)):
        if mine:
            return jsonify(error="Connect YouTube in Settings to see your own channel."), 401
        return jsonify(error="YouTube needs access. Add a free YouTube API key to tubescope.config.json "
                             "(README: Just want trending videos?) or click Connect YouTube in Settings."), 401
    try:
        yt = (get_youtube_service(interactive=False) if mine or not key
              else build("youtube", "v3", developerKey=key))
        options = {"part": "snippet,statistics,contentDetails", "maxResults": 30}
        licensed = request.args.get('reuse') == '1' and query and not mine
        if licensed:
            options['part'] += ',status'
        market = {"regionCode": geo} if geo != "WORLD" else {}
        if mine:
            channel = yt.channels().list(part="snippet,contentDetails", mine=True).execute()["items"][0]
            account = {"id": channel["id"], "title": channel["snippet"]["title"]}
            playlist = channel["contentDetails"]["relatedPlaylists"]["uploads"]
            page = yt.playlistItems().list(part="contentDetails", playlistId=playlist, maxResults=30, **paging).execute()
            next_token = page.get("nextPageToken")
            options["id"] = ",".join(i["contentDetails"]["videoId"] for i in page.get("items", []))
        elif query or (source_feed and newest):
            search = dict(part="snippet",type="video",maxResults=25,**market,**paging)
            if query:
                search['q'] = query
                if licensed:
                    search['videoLicense'] = 'creativeCommon'
            if request.args.get('broadcast') == 'live':
                search.update(eventType='live', order='viewCount')
            else:
                since = datetime.now(timezone.utc) - timedelta(hours=spans.get(window, days * 24))
                search.update(order='date' if newest else 'viewCount', publishedAfter=since.strftime("%Y-%m-%dT%H:%M:%SZ"))
            page = yt.search().list(**search).execute()
            next_token = page.get("nextPageToken")
            options["id"] = ",".join(i["id"]["videoId"] for i in page.get("items", []))
        else:
            options.update(chart="mostPopular", **market, **paging)
            if source_feed:
                options['maxResults'] = 50
        if "id" in options:
            if not options["id"]:
                return jsonify(items=[], account=account, updated=int(time.time()), next_page=next_token)
            del options["maxResults"]
        videos = yt.videos().list(**options).execute()
        if 'chart' in options:
            next_token = videos.get('nextPageToken')
        items = []
        now = int(time.time())
        for v in videos.get("items", []):
            if licensed and not reusable_video(v,request.args.get('destination')):
                continue
            info, stats = v["snippet"], v.get("statistics", {})
            published = datetime.fromisoformat(info["publishedAt"].replace("Z", "+00:00"))
            if source_feed:
                if info.get('liveBroadcastContent','none') != 'none' or published.timestamp()>time.time():
                    continue
                if window and now-published.timestamp()>spans[window]*3600:
                    continue
                if v.get('contentDetails',{}).get('duration') in ('P0D','PT0S'):
                    continue
            hours = max(1, (datetime.now(timezone.utc) - published).total_seconds() / 3600)
            views = int(stats["viewCount"]) if "viewCount" in stats else None
            thumbs = info.get("thumbnails", {})
            image = next((thumbs[k]["url"] for k in ("medium", "high", "default") if k in thumbs), "")
            items.append(dict(video_id=v["id"], title=info["title"], channel=info["channelTitle"],
                              channel_id=info.get("channelId"), thumbnail=image, published_at=int(published.timestamp()),
                              duration=youtube_duration(v.get("contentDetails", {}).get("duration")),
                              license=v.get("status",{}).get("license"), broadcast=info.get("liveBroadcastContent", "none"),
                              published=published.strftime("%Y%m%d"), views=views,
                              likes=int(stats["likeCount"]) if "likeCount" in stats else None,
                              vph=round(views / hours) if views is not None else None,
                              tags=", ".join(info.get("tags", [])), **observed_pace(v["id"], views, now)))
        order = "published_at" if newest or (source_feed and mine) else ("views" if source_feed and query else "vph")
        if query and not mine and request.args.get("recommend") == "1":
            recommendation_formats(yt, sorted(items, key=lambda i: i["vph"] or 0, reverse=True), now)
        response = jsonify(items=sorted(items, key=lambda i: i[order] or 0, reverse=True),
                           account=account, updated=now, next_page=next_token)
        response.headers['Cache-Control'] = 'no-store'
        return response
    except Exception as error:
        if getattr(error,'resp',None) is not None or type(error).__name__=='RefreshError':
            return jsonify(error=media.explain(error)),502
        return jsonify(error="YouTube could not return videos. Check the login, Data API access and quota."), 502


@app.route("/")
def index():
    return render_template("index.html",roi_enabled=True,
                           auto_channel=dict(id=AUTO_CHANNEL_ID,name=AUTO_CHANNEL_NAME) if AUTO_CHANNEL_ID else None,india=regions.INDIA,scripts={k:v[0] for k,v in regions.SCRIPTS.items()})


if __name__ == "__main__" or os.environ.get("FLASK_RUN_FROM_CLI")=="true":
    threading.Thread(target=roi_dispatch,daemon=True,name='roi-upload').start()
    if watchlist.auto_since:
        watchlist.start()

if __name__ == "__main__":
    url = "http://127.0.0.1:5000"
    print(f"Starting YouTube Channel Studio Dashboard at {url}")
    threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=5000, debug=False)
