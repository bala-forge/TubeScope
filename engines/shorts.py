"""Local scene and audio analysis, vertical rendering and editable Short metadata."""
from datetime import datetime
from bisect import bisect_right
from pathlib import Path
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid

from concurrent.futures import ThreadPoolExecutor

from . import tracking, media, framing

COLLECTION = 'TubeScope Shorts'
MANIFEST = 'short.info.json'


def reserve(folder, required=300_000_000):
    if shutil.disk_usage(folder).free < required:
        raise ValueError('Not enough free space. Free up disk space before processing.')


def inspect_media(path):
    result = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
        '-format_whitelist','mov,matroska,webm,avi,flv,mp4,m4a,3gp,3g2,mj2', '-show_entries',
        'stream=codec_type,width,height:format=duration', '-of', 'json', str(path)],
        capture_output=True, text=True, timeout=45, check=True)
    info = json.loads(result.stdout)
    if not any(s['codec_type'] == 'video' for s in info['streams']):
        raise ValueError('No video track found')
    try:
        duration = float(info['format']['duration'])
    except (KeyError,TypeError,ValueError):
        raise ValueError('Could not determine video length. Choose a complete recording.') from None
    if not math.isfinite(duration) or duration < 2:
        raise ValueError('Choose footage at least two seconds long')
    return duration, any(s['codec_type'] == 'audio' for s in info['streams'])


def observations(path, audio, duration=None, progress=None):
    cmd = ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-threads', '2', '-i', str(path),
           '-vf', 'fps=3,scale=160:-2,scdet=threshold=7:sc_pass=0,signalstats,'
                  'metadata=print:key=lavfi.scd.score:file=-,metadata=print:key=lavfi.signalstats.YDIF:file=-']
    if audio:
        cmd += ['-af', 'silencedetect=noise=-35dB:d=0.4']
    cmd += ['-f', 'null', '-']
    def report(percent):
        if progress:
            progress(f'Analyzing scenes and pauses · {percent}%',.15+.001*percent)
    res = media.ffmpeg_progress(cmd,duration,report,2700)
    # A subject moving at constant speed may have a near-zero scene cut score.
    # Reward continuing movement, with a cap so flashes cannot dominate the edit.
    changes = dict(re.findall(r'pts_time:([\d.]+)\s+lavfi.signalstats.YDIF=([\d.e+-]+)',res.stdout))
    motion = [(float(t), max(float(v), min(6., float(changes.get(t,0))*.8))) for t,v in
              re.findall(r'pts_time:([\d.]+)\s+lavfi.scd.score=([\d.]+)',res.stdout)]
    silence = [(float(a), float(b)) for a,b in zip(
        re.findall(r'silence_start: ([\d.]+)',res.stderr), re.findall(r'silence_end: ([\d.]+)',res.stderr))]
    return motion, silence


def choose_clips(duration, seconds, count, motion, silence):
    """Separate time bands prevent overlapping cuts and give later scenes a chance."""
    length = min(duration, seconds)
    count = min(count, max(1, int(duration // length)))
    width = duration / count
    result = []
    for i in range(count):
        lo, hi = i * width, (i + 1) * width - length
        frames = [(t,v) for t,v in motion if lo <= t < hi + length]
        pauses = [(a,b) for a,b in silence if b > lo and a < hi + length]
        starts = {lo, hi}
        starts.update(b for _,b in pauses if lo <= b <= hi)
        starts.update(t for t,v in frames if v >= 7 and t <= hi)
        starts.update(range(math.ceil(lo), math.floor(hi)+1, max(1,int(width/100))))
        def quality(t):
            movement = sum(min(v, 16) * (2 if p < t+3 else 1) for p,v in frames if t <= p < t+length)
            quiet = sum(max(0,min(b,t+length)-max(a,t)) for a,b in pauses)
            boundary = any(abs(t-b)<0.1 for _,b in pauses)
            return movement / length - 16*quiet/length + (2 if boundary else 0)
        # Bound scoring work on very long or rapidly edited footage.
        candidates = sorted(starts)
        best = max(candidates[::max(1,len(candidates)//250)], key=quality)
        result.append((round(best,3),round(length,3)))
    return result


def scene_boundaries(motion, duration):
    """Scores below seven include continuous movement. Merge flashes into one cut."""
    cuts = []
    for t, score in sorted(motion):
        if score < 7 or t < .5 or duration-t < .5:
            continue
        if cuts and t-cuts[-1][0] < .65:
            if score > cuts[-1][1]:
                cuts[-1] = t,score
        else:
            cuts.append((t,score))
    return [round(t,3) for t,_ in cuts]


def scene_clips(duration, seconds, count, motion, silence, cuts):
    """Prefer complete sequences of shots, with an exact-length fallback for long takes."""
    if not cuts or duration <= seconds:
        return choose_clips(duration,seconds,count,motion,silence)
    bounds = [0., *cuts, duration]
    # Build a small set of scene-aligned candidates at each start. Cumulative
    # activity keeps scoring linear in the number of samples even for long edits.
    samples = sorted(motion)
    times = [t for t,_ in samples]
    activity = [0.]
    for _,v in samples:
        activity.append(activity[-1]+min(10,v))
    def energy(start,end):
        return activity[bisect_right(times,end)]-activity[bisect_right(times,start)]
    pauses = sorted(silence)
    ends = [b for _,b in pauses]
    def score(start,end):
        length = end-start
        quiet = 0.
        for i in range(bisect_right(ends,start),len(pauses)):
            a,b = pauses[i]
            if a >= end:
                break
            quiet += max(0,min(b,end)-max(a,start))
        return ((energy(start,end)+energy(start,min(start+3,end)))/length
                - 18*quiet/length + 7*length/seconds)
    minimum = max(3,seconds*.45)
    # Pick non-overlapping sequences in source order. Limit the number of
    # clips by the requested duration unless shorter whole shots fit naturally.
    candidates = []
    for start in bounds[:-1]:
        last = bisect_right(bounds,start+seconds+.00001)-1
        for j in (last,last-1):
            if j>0 and bounds[j]-start >= minimum:
                candidates.append((start,bounds[j],score(start,bounds[j])))
    # Weighted interval scheduling preserves adjacent good shots. A long scene
    # can still contribute an action window when it has no usable internal cut.
    for start,length in choose_clips(duration,seconds,count,motion,silence):
        candidates.append((start,start+length,score(start,start+length)-5))
    candidates.sort(key=lambda x:x[1])
    finishes = [end for _,end,_ in candidates]
    prev = [(0.,[])]*(len(candidates)+1)
    for _ in range(count):
        best = [(0.,[])]
        for i,(start,end,quality) in enumerate(candidates):
            value,seq = prev[bisect_right(finishes,start+.00001,0,i)]
            take = (value+max(1,20+quality),seq+[(round(start,3),round(end-start,3))])
            best.append(max(take,best[-1],key=lambda x:x[0]))
        prev = best
    return prev[-1][1]


def filename(data):
    return 'video.mp4' if data.get('format')=='video' else 'short.mp4'


def metadata(title, keyword, tags, index, total, start, length, source_id, chapters, kind='short', quality=720):
    base = re.sub(r'https?://\S+|#\S+', '', title).strip(' -|') or title
    topic = (keyword or base).strip()[:68]
    overlaps = []
    for c in chapters:
        if not isinstance(c,dict) or not isinstance(c.get('title'),str):
            continue
        try:
            overlap = min(start+length,float(c['end_time']))-max(start,float(c['start_time']))
        except (KeyError, TypeError, ValueError):
            continue
        if overlap > 0:
            overlaps.append((overlap,c['title']))
    chapter = max(overlaps,default=(0,''))[1]
    detail = chapter or base.split('|')[0].strip()
    suffix = f' · Part {index}' if total > 1 else ''
    if not detail or detail.casefold() in topic.casefold():
        headline = topic
    elif topic.casefold() in detail[:100-len(suffix)].casefold():
        headline = detail
    else:
        headline = f'{topic} — {detail}'
    headline = headline[:100-len(suffix)].rstrip(' —-') + suffix
    description = f'{chapter or base}\n\n{topic}{suffix}' if topic.casefold()!=base.casefold() or suffix else base
    if source_id and re.fullmatch(r'[a-zA-Z0-9_-]{11}', str(source_id)):
        description += f'\n\nFull video https://www.youtube.com/watch?v={source_id}'
    if kind=='short':
        description += '\n\n#Shorts'
    else:
        description = re.sub(r'(?i)#shorts\b','',description).strip()
        tags = [t for t in tags if str(t).lower().lstrip('#')!='shorts']
    width,height = (n*quality//9 for n in framing.RATIOS[kind])
    unique = {}
    for tag in [topic, *tags] + (['Shorts'] if kind=='short' else []):
        tag = tag.strip().lstrip('#')[:60]
        if len(unique) < 29 and tag and ',' not in tag and sum(len(v)+3 for v in unique.values()) + len(tag) < 440:
            unique.setdefault(tag.casefold(),tag)
    return dict(title=headline, description=description[:4800], tags=list(unique.values()),
                width=width, height=height, format=kind, duration_string=f'{int(length)//60}:{int(length)%60:02}',
                channel='Shorts studio', generated_clip=True, generated_short=kind=='short', source_id=source_id, source_title=title,
                start=start, length=length, created=int(datetime.now().timestamp()))


def render(path, folder, data, layout, track=None):
    folder = folder.resolve()
    path = Path(path).resolve()
    reserve(folder)
    target = folder / filename(data)
    width,height = data.get('width',720),data.get('height',1280)
    kind = data.get('format','short')
    data['layout'] = layout
    if track:
        data['tracking'] = track.summary()
    if track:
        graph = tracking.crop_graph(track, folder, width, height)
    elif layout == 'crop':
        graph = f'[0:v:0]{framing.scale(width,height,cover=True)},crop={width}:{height},setsar=1[v]'
    else:
        graph = framing.full_frame(width,height)
    subprocess.run(['ffmpeg','-nostdin','-v','error','-threads','2','-ss',str(data['start']),'-i',str(path),
        '-t',str(data['length']),'-filter_complex_threads','2','-filter_complex',graph,
        '-map','[v]','-map','0:a:0?','-c:v','libx264','-threads','3','-preset','veryfast','-crf','21',
        '-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart',str(target)],
        cwd=folder, check=True, capture_output=True, timeout=1200)
    (folder/'pan.txt').unlink(missing_ok=True)
    framing.verify(target,kind,(width,height))
    rendered, _ = inspect_media(target)
    if abs(rendered-data['length']) > 1.5:
        raise ValueError('Rendered clip duration did not match the selected segment.')
    subprocess.run(['ffmpeg','-nostdin','-v','error','-ss','0.5','-i',str(target),'-frames:v','1',
                    '-vf','scale=360:640' if kind=='short' else 'scale=640:360',str(folder/'cover.jpg')],check=True,capture_output=True,timeout=60)
    save_metadata(folder,data)


def save_metadata(folder, data):
    with tempfile.NamedTemporaryFile('w',encoding='utf-8',dir=folder,delete=False) as out:
        json.dump(data,out,ensure_ascii=False)
    os.replace(out.name,folder/MANIFEST)


def clip_folder(root, folder):
    base = Path(root).resolve()/COLLECTION
    candidate = Path(folder).resolve()
    if (base.is_symlink() or candidate.parent != base or not (candidate/MANIFEST).is_file()
            or (candidate/MANIFEST).is_symlink() or (candidate/'short.mp4').is_symlink()):
        raise ValueError('Select a generated clip in the current library.')
    data=json.loads((candidate/MANIFEST).read_text())
    if not (data.get('generated_short') or data.get('generated_clip')) or (candidate/filename(data)).is_symlink():
        raise ValueError('Invalid clip metadata.')
    return candidate,data


def fetch_source(source, work, notify=lambda message: None):
    reserve(work)
    last = -1
    def hook(event):
        nonlocal last
        if event.get('status') != 'downloading':
            return
        total = event.get('total_bytes') or event.get('total_bytes_estimate')
        done = event.get('downloaded_bytes') or 0
        if not total:
            return
        if total > 600_000_000:
            raise ValueError('Source stream exceeds 600 MB. Import a local file.')
        pct = min(100, int(100*done/total))
        if pct//10 != last:
            notify(f'Downloading footage · {pct}%')
            last = pct//10
            reserve(work,300_000_000+max(0,total-done))
    return media.download('https://www.youtube.com/watch?v='+source['id'],work,
        dict(outtmpl='source.%(ext)s', max_filesize=600_000_000, progress_hooks=[hook],
             format_sort=['res:1080','vcodec:h264','acodec:m4a']), notify, inspect_media)


def prepared_sources(root, sources, notify):
    """Keep at most one source ahead of the renderer. Release inputs after each video."""
    root = Path(root).resolve()
    root.mkdir(parents=True,exist_ok=True)
    def prepare(index):
        source = sources[index]
        if source.get('path'):
            return source
        notify(index,'Waiting for download')
        path,info = fetch_source(source,work/str(index),lambda msg: notify(index,msg))
        return dict(source, path=str(path), title=info.get('title'), tags=info.get('tags'),
                    chapters=info.get('chapters'))
    with tempfile.TemporaryDirectory(prefix='.work-',dir=root) as tmp, ThreadPoolExecutor(max_workers=1) as pool:
        work = Path(tmp)
        def submit(index):
            (work/str(index)).mkdir()
            return pool.submit(prepare,index)
        pending = None
        for index in range(len(sources)):
            future = pending or submit(index)
            try:
                source = future.result()
            except Exception as error:
                source = error
            pending = None
            if index+1 < len(sources) and shutil.disk_usage(work).free > 1_600_000_000:
                pending = submit(index+1)
            yield source
            shutil.rmtree(work/str(index))


def process_source(root, source, options, progress, on_error=None):
    collection=Path(root).resolve()/COLLECTION
    if collection.is_symlink():
        raise ValueError('Use a local Shorts folder.')
    collection.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.work-',dir=collection) as tmp:
        work=Path(tmp)
        if source.get('path'):
            path,info=Path(source['path']), source
        else:
            progress('Downloading selected footage',0)
            path,info=fetch_source(source,work)
        progress('Analyzing scenes and pauses',0.15)
        duration,audio=inspect_media(path)
        focus=source.get('focus')
        cuts = []
        by_scene = options.get('cuts','scene')=='scene'
        if focus:
            start = focus['time']
            if start > duration-2:
                raise ValueError('Choose a starting point at least two seconds before the end.')
            clips=[(start,min(options['seconds'],duration-start))]
        else:
            motion,silence=observations(path,audio,duration,progress)
            cuts=scene_boundaries(motion,duration)
            progress(f'Found {len(cuts)+1} scenes · selecting clips',.25)
            params=(duration,options['seconds'],options['count'],motion,silence)
            clips=scene_clips(*params,cuts) if by_scene else choose_clips(*params)
        kind = options.get('format','short')
        aspect = 9/16 if kind=='short' else 16/9
        for i,(start,length) in enumerate(clips):
            try:
                base = .25+.75*i/len(clips)
                track = None
                boundaries = [round(t-start,3) for t in cuts if start+.05<t<start+length-.05]
                if options['layout']=='track':
                    progress(f'Tracking subject in clip {i+1} of {len(clips)}', base)
                    try:
                        track = tracking.track(tracking.sampled_frames(path,start,length),
                                               options.get('motion','smooth'),focus.get('point') if focus else None,aspect,
                                               cut_times=boundaries, detect_objects=True)
                    except (ValueError, subprocess.SubprocessError, tracking.cv.error) as error:
                        progress('Keeping full frame · '+media.explain(error), base)
                    if track and track.reason:
                        progress('Keeping full frame · '+track.reason,base+.2/len(clips))
                progress(f'Rendering clip {i+1} of {len(clips)}',base+(.23/len(clips) if track else 0))
                data=metadata(info.get('title') or 'Short',source.get('keyword',''),
                    source.get('keywords',[])+list(info.get('tags') or []),i+1,len(clips),start,length,
                    source.get('id'),info.get('chapters') or [],kind,options.get('quality',720))
                data.update(scene_cuts=boundaries, cut_mode='manual' if focus else 'scene' if by_scene else 'timed',
                            batch=options.get('batch'), position=source.get('order',0)*5+i)
                output=work/f'clip-{i}'
                output.mkdir()
                if track:
                    data['motion'] = options.get('motion','smooth')
                    data['picked'] = bool(focus and focus.get('point'))
                try:
                    render(path,output,data,'fit' if not track and options['layout']=='track' else options['layout'],track)
                except (subprocess.CalledProcessError, ValueError) as error:
                    if not track or not (track.offsets or track.panel):
                        raise
                    progress('Tracking render failed. Retrying full frame · '+media.explain(error),base)
                    shutil.rmtree(output)
                    output.mkdir()
                    data.pop('tracking',None)
                    render(path,output,data,'fit')
                final=collection/(datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:10])
                output.rename(final)
                yield str(final)
            except Exception as error:
                if on_error is None:
                    raise
                on_error(i+1, error)
