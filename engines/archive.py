"""Portable per-video details and upload receipts. No stream links or login data."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import parse_qs, urlsplit

MANIFEST = 'archive.json'
RECEIPT = '.tubescope-upload.json'
FIELDS = ('id', 'title', 'webpage_url', 'channel', 'channel_id', 'channel_url', 'uploader',
          'uploader_id', 'uploader_url', 'upload_date', 'timestamp', 'duration', 'duration_string',
          'view_count', 'like_count', 'comment_count', 'categories', 'tags', 'description',
          'chapters', 'language', 'license', 'availability', 'width', 'height', 'fps', 'vcodec',
          'acodec', 'thumbnail')


def video_id(url):
    parts = urlsplit(url)
    path = parts.path.strip('/').split('/')
    if parts.hostname == 'youtu.be':
        value = path[0]
    elif path[0] == 'watch':
        value = parse_qs(parts.query).get('v', [''])[0]
    elif path[0] in ('shorts','live','embed') and len(path) == 2:
        value = path[1]
    else:
        return None
    return value if re.fullmatch(r'[a-zA-Z0-9_-]{11}', value) else None


def write(video, info, thumbnail, notice):
    folder = video.parent
    data = {key:info.get(key) for key in FIELDS}
    data.update(schema='tubescope.archive.1', epoch=int(time.time()), video_file=video.name,
                size_bytes=video.stat().st_size)
    data['webpage_url'] = 'https://www.youtube.com/watch?v=' + info['id']
    (folder/'description.txt').write_text(info.get('description') or '', encoding='utf-8')
    (folder/'tags.txt').write_text(', '.join(info.get('tags') or []), encoding='utf-8')
    cover = next((p for p in folder.iterdir() if p.suffix in ('.jpg','.webp','.png','.jpeg')), None)
    if thumbnail and not cover:
        try:
            subprocess.run(['ffmpeg','-nostdin','-v','error','-ss','0.5','-i',str(video),
                            '-frames:v','1','-vf','scale=640:-2',str(folder/'cover.jpg')],
                           check=True, capture_output=True, timeout=45)
            if (folder/'cover.jpg').is_file():
                data['cover_source'] = 'video frame'
        except (OSError, subprocess.SubprocessError):
            notice('Could not generate a preview image.')
    elif cover:
        data['cover_source'] = 'YouTube'
    data['files'] = sorted(p.name for p in folder.iterdir() if p.is_file())
    (folder/MANIFEST).write_text(json.dumps(data, ensure_ascii=False, indent=2),encoding='utf-8')


def read(path):
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 2_000_000:
            return {}
        data = json.loads(path.read_text(encoding='utf-8'))
        return data if isinstance(data,dict) else {}
    except (OSError,ValueError):
        return {}


def fingerprint(video):
    stat = video.stat()
    return dict(video_file=video.name, size_bytes=stat.st_size, modified_ns=stat.st_mtime_ns)


def uploaded(video):
    data = read(video.parent/RECEIPT)
    if data and data.get('source') == fingerprint(video):
        return data.get('uploaded_id')


def record(video, source, video_id, body):
    receipt = video.parent/RECEIPT
    if receipt.exists() and not read(receipt).get('source'):
        raise ValueError('Existing receipt is not a TubeScope record.')
    with tempfile.NamedTemporaryFile('w', dir=video.parent, encoding='utf-8', delete=False) as out:
        json.dump(dict(source=source, uploaded_id=video_id, submitted=body,
                       uploaded_at=datetime.now(timezone.utc).isoformat()), out, ensure_ascii=False, indent=2)
    os.replace(out.name,receipt)
