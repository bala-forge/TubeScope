"""One YouTube transfer at a time, including Shorts source prefetch."""
import json
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

import yt_dlp

transfer = threading.Lock()


def ffmpeg_progress(cmd, duration, progress, timeout):
    # Keep FFmpeg's machine-readable progress separate from the scene metrics on stdout.
    cmd[1:1] = ['-stats_period','2','-progress','pipe:2']
    deadline = time.monotonic()+timeout
    previous = 0
    with subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE) as process:
        try:
            while True:
                try:
                    out,err = process.communicate(timeout=3)
                    break
                except subprocess.TimeoutExpired as sample:
                    if time.monotonic() >= deadline:
                        raise subprocess.TimeoutExpired(cmd,timeout)
                    matches = re.findall(rb'out_time_us=(\d+)',sample.stderr or b'')
                    if matches and progress and duration:
                        percent = min(99,int(int(matches[-1])/duration/10000))
                        if percent >= previous+2:
                            previous = percent
                            progress(percent)
        except BaseException:
            process.kill()
            process.communicate()
            raise
        result = subprocess.CompletedProcess(cmd,process.returncode,out.decode(errors='replace'),err.decode(errors='replace'))
        result.check_returncode()
        return result


def runtime_options():
    node = shutil.which('node')
    if not node:
        # A desktop launcher may not inherit the shell's nvm PATH.
        versions = Path.home().glob('.nvm/versions/node/v*/bin/node')
        node = max(versions, key=lambda p: tuple(map(int, re.findall(r'\d+', p.parents[1].name))), default=None)
    return {'js_runtimes': {'node': {'path': str(node)}}} if node else {}


def explain(error):
    text = str(error)
    if isinstance(error, subprocess.CalledProcessError):
        detail = error.stderr or ''
        if isinstance(detail, bytes):
            detail = detail.decode(errors='replace')
        text = 'Media processing failed. ' + ' '.join(detail.strip().splitlines()[-2:])
    elif isinstance(error, subprocess.TimeoutExpired):
        return 'Media processing timed out. Try a shorter recording.'
    elif hasattr(error, 'resp'):
        try:
            api = json.loads(error.content)['error']
            text = api['message']
            reason = (api.get('errors') or [{}])[0].get('reason')
            if reason in ('insufficientPermissions','authError','youtubeSignupRequired'):
                return 'Reconnect the channel with upload permission in Settings.'
            if reason:
                text = f'{reason} · {text}'
        except (KeyError, TypeError, ValueError):
            text = 'YouTube API request failed. Check channel permissions and quota.'
    elif 'invalid_grant' in text or 'RefreshError' in type(error).__name__:
        return 'Google login expired. Reconnect your channel in Settings.'
    elif 'HTTP Error 403' in text or '403: Forbidden' in text:
        return 'YouTube refused this download (403). Import a local copy you have permission to use.'
    elif 'HTTP Error 429' in text:
        return 'YouTube rate limit reached (429). Wait before retrying or import a local copy.'
    text = re.sub(r'\x1b\[[0-9;]*m', '', text)
    return re.sub(r'https?://\S+', '[link]', ' '.join(text.split()))[:280] or type(error).__name__


def download(url, work, options, notice, verify):
    """Retry with a fresh extraction and a combined stream in a clean directory."""
    with transfer:
        formats = ['bv*[width<=1920][height<=1920]+ba/b[width<=1920][height<=1920]/b', 'b[ext=mp4][height<=720]/b[height<=720]/b']
        original = formats[0]
        options = options.copy()
        captions = {}
        attempt = 0
        while formats:
            fmt = formats.pop(0)
            attempt += 1
            stage = work / f'attempt-{attempt-1}'
            stage.mkdir()
            opts = {**runtime_options(), **options, 'format':fmt, 'noplaylist':True,
                    'quiet':True, 'noprogress':True, 'socket_timeout':20, 'retries':3,
                    'fragment_retries':3, 'abort_on_unavailable_fragments':True,
                    'merge_output_format':'mp4', 'ignoreerrors':False,
                    'outtmpl':str(stage / options['outtmpl']),
                    'match_filter':lambda info, **kw: 'Choose a completed recording'
                    if info.get('live_status') in ('is_live','is_upcoming') else None}
            if fmt != original:
                opts.update(writesubtitles=False, writeautomaticsub=False, getcomments=False,
                            writethumbnail=False, postprocessors=[])
            try:
                with yt_dlp.YoutubeDL(opts) as dl:
                    info = dl.extract_info(url, download=True)
                    if not info or not info.get('id') or info.get('_type') in ('playlist','multi_video'):
                        raise ValueError('Choose a single available recording.')
                    folder = Path(dl.prepare_filename(info)).parent
                    if not folder.resolve().is_relative_to(stage.resolve()):
                        raise ValueError('Invalid download path.')
                    video = next((p for p in folder.iterdir() if p.suffix.lower() in
                                  ('.mp4','.mkv','.webm','.mov') and not re.search(r'\.f\d+\.',p.name)), None)
                    if not video:
                        raise ValueError('No complete video returned. Check size and availability or import a local copy.')
                    verify(video)
                    for name, saved in captions.items():
                        if not (folder/name).exists():
                            saved.rename(folder/name)
                    return video, info
            except (yt_dlp.utils.DownloadError, ValueError, subprocess.CalledProcessError) as error:
                reason = str(error).lower()
                # A later optional language can fail after earlier tracks were saved.
                for item in stage.rglob('*'):
                    if item.suffix in ('.vtt','.srt','.ttml','.json3','.ass','.srv1','.srv2','.srv3') and item.is_file() and item.stat().st_size:
                        saved = work/('caption-'+str(len(captions)))
                        if item.name not in captions:
                            item.rename(saved)
                            captions[item.name] = saved
                if 'subtitle' in reason and opts.get('writesubtitles'):
                    # A throttled caption endpoint must not cancel the main video.
                    options.update(writesubtitles=False,writeautomaticsub=False)
                    formats.insert(0,fmt)
                    notice('Subtitles unavailable' + (' (429)' if '429' in reason else '') +
                           '. Keeping available tracks and continuing at the original quality.')
                elif not formats or any(s in reason for s in
                                        ('private video','unavailable','sign in','429','no space left')):
                    raise
                else:
                    notice(explain(error) + ' Retrying as a single video stream without optional extras.')
                shutil.rmtree(stage)
