"""Local, model-free subject tracking and FFmpeg crop keyframes for Shorts."""
from dataclasses import dataclass
import math
import subprocess

import cv2 as cv
import numpy as np

from . import framing

RATE = 8
SIZE = 384
cv.setNumThreads(2)


def sampled_frames(path, start, length):
    # FFmpeg applies rotation and samples by presentation time (including VFR).
    # Only one selected segment is held in memory, at most 481 small gray frames.
    result = subprocess.run([
        'ffmpeg', '-nostdin', '-v', 'error', '-threads', '2', '-ss', str(start), '-i', str(path),
        '-t', str(length), '-map', '0:v:0', '-an', '-vf',
        f'fps={RATE},{framing.scale(SIZE,SIZE)},format=gray',
        '-frames:v', str(math.ceil(length * RATE) + 1), '-f', 'image2pipe', '-vcodec', 'pgm', '-'
    ], timeout=300, check=True, capture_output=True)
    data, offset = result.stdout, 0
    while offset < len(data):
        end = data.index(b'\n255\n', offset)
        magic, w, h = data[offset:end].split()
        if magic != b'P5':
            raise ValueError('Unexpected frame format')
        offset = end + 5
        size = int(w) * int(h)
        yield np.frombuffer(data, dtype=np.uint8, count=size, offset=offset).reshape(int(h), int(w))
        offset += size


def background_shift(previous, current):
    """Align handheld camera motion when features span most of the frame."""
    pts = cv.goodFeaturesToTrack(previous, 130, 0.025, 7)
    if pts is None or len(pts) < 10:
        return 0., 0.
    dest, valid, errors = cv.calcOpticalFlowPyrLK(previous, current, pts, None,
                                                  winSize=(17, 17), maxLevel=2)
    good = ((valid > 0) & (errors < 23)).ravel()
    origin = pts[good, 0]
    if len(origin) < 8:
        return 0., 0.
    vectors = dest[good, 0] - origin
    shift = np.median(vectors, axis=0)
    support = np.max(np.abs(vectors - shift), axis=1) < 2
    if support.sum() < 7 or np.any(np.ptp(origin[support], axis=0) < np.array(previous.shape[::-1]) * .4):
        return 0., 0.
    return tuple(float(i) for i in shift)


def moving_regions(previous, frame, shift):
    h, w = frame.shape
    dx, dy = shift
    aligned = cv.warpAffine(previous, np.float32([[1, 0, dx], [0, 1, dy]]), (w, h),
                            borderMode=cv.BORDER_REPLICATE)
    diff = cv.absdiff(aligned, frame)
    # Ignore edges exposed by panning.
    bx, by = min(w//6, 2 + int(abs(dx))), min(h//6, 2 + int(abs(dy)))
    diff[:, :bx] = diff[:, -bx:] = 0
    diff[:by] = diff[-by:] = 0
    changed = cv.threshold(diff, 19, 255, cv.THRESH_BINARY)[1]
    amount = cv.countNonZero(changed) / frame.size
    if amount > .49 or cv.mean(diff)[0] > 38:
        return [], True
    mask = cv.dilate(changed, np.ones((9, 11), np.uint8))
    _, _, boxes, _ = cv.connectedComponentsWithStats(mask)
    candidates = []
    for x, y, width, height, _ in boxes[1:]:
        area = cv.countNonZero(changed[y:y+height, x:x+width])
        if area < max(10, frame.size * .00025) or width * height > frame.size * .56:
            continue
        candidates.append((np.array([x + width/2, y + height/2]), float(area)))
    return candidates, False


def foreground_objects(frame):
    """Find compact subjects against a consistent background without a trained model."""
    h,w = frame.shape
    edges = np.concatenate((frame[0], frame[-1], frame[:,0], frame[:,-1]))
    background = np.median(edges)
    spread = np.median(np.abs(edges-background))
    if spread > 30:
        return []
    mask = (np.abs(frame.astype(np.float32)-background)>max(32,spread*3)).astype(np.uint8)
    if cv.countNonZero(mask) > frame.size*.55:
        return []
    kernel = np.ones((5,5),np.uint8)
    mask = cv.morphologyEx(mask,cv.MORPH_CLOSE,kernel,iterations=2)
    _,_,boxes,centers = cv.connectedComponentsWithStats(mask)
    candidates = []
    for (x,y,bw,bh,area),center in zip(boxes[1:],centers[1:]):
        if (area < frame.size*.004 or area > frame.size*.46 or area < bw*bh*.22
                or min(bw,bh)<7 or bw>w*.9 or bh>h*.96):
            continue
        candidates.append((center,float(area)))
    return candidates


def match_patch(frame, patch, predicted):
    """Reacquire the marked object near its predicted location."""
    h, w = frame.shape
    ph, pw = patch.shape
    x, y = np.rint(predicted).astype(int)
    r = max(24, int(max(w, h)*.14))
    x0, y0 = max(0, x-r-pw//2), max(0, y-r-ph//2)
    area = frame[y0:y+r+ph//2+1, x0:x+r+pw//2+1]
    if area.shape[0] < ph or area.shape[1] < pw:
        return None
    _, score, _, loc = cv.minMaxLoc(cv.matchTemplate(area, patch, cv.TM_CCOEFF_NORMED))
    if score < .63:
        return None
    return np.array([x0+loc[0]+pw//2, y0+loc[1]+ph//2], dtype=float)


def follow_features(previous, frame, center):
    """Vote on local displacement using corners that track back to their origin."""
    h, w = frame.shape
    r = max(12, int(min(h, w)*.12))
    x, y = np.rint(center).astype(int)
    x0, y0 = max(0, x-r), max(0, y-r)
    area = previous[y0:y+r+1, x0:x+r+1]
    pts = cv.goodFeaturesToTrack(area, 32, .025, 4)
    if pts is None or len(pts)<4:
        return None
    pts += np.float32([x0, y0])
    params = dict(winSize=(15,15), maxLevel=2)
    end, ok, err = cv.calcOpticalFlowPyrLK(previous, frame, pts, None, **params)
    back, valid, _ = cv.calcOpticalFlowPyrLK(frame, previous, end, None, **params)
    stable = ((ok>0) & (valid>0) & (err<20) & (np.linalg.norm(back-pts,axis=2)<1.3)).ravel()
    vectors = (end-pts)[stable,0]
    if len(vectors)<4:
        return None
    shift = np.median(vectors,axis=0)
    if np.count_nonzero(np.linalg.norm(vectors-shift,axis=1)<2.5)<max(4,len(pts)*.45):
        return None
    return center+shift


def graphic_region(frame):
    """Locate dense print on a bright side panel, ignoring lower thirds."""
    h,w = frame.shape
    k = np.ones((5,7),np.uint8)
    ink = cv.morphologyEx(frame,cv.MORPH_BLACKHAT,k)
    mask = ((ink>45)&(cv.dilate(frame,k)>224)).astype(np.uint8)
    joined = cv.morphologyEx(mask,cv.MORPH_CLOSE,np.ones((3,10),np.uint8))
    lines = []
    for x,y,bw,bh,_ in cv.connectedComponentsWithStats(joined)[2][1:]:
        if bw < .18*w or not 3<=bh<=h*.16 or y>h*.76:
            continue
        if cv.countNonZero(mask[y:y+bh,x:x+bw]) < bw*1.4:
            continue
        if np.mean(frame[y:y+bh,x:x+bw]>210)>.28:
            lines.append((x/w,(x+bw)/w,y/h))
    if not lines:
        return None
    left,right = min(l[0] for l in lines),max(l[1] for l in lines)
    if right-left<.3:
        return None
    if right<.49 and left<.1:
        return ('left',float(right),float(min(l[2] for l in lines)))
    if left>.51 and right>.90:
        return ('right',float(1-left),float(min(l[2] for l in lines)))
    return ('wide',1.,0.)


def separated_subjects(frame, horizontal, visible):
    objects = foreground_objects(frame)
    if len(objects)<2:
        return False
    largest = max(area for _,area in objects)
    points = [p[0 if horizontal else 1] for p,area in objects if area>=largest*.45]
    return max(points)-min(points) > visible*.84


@dataclass
class Path:
    axis: str
    offsets: list
    cuts: list
    matches: int
    reason: str = ''
    panel: tuple = ()
    feature_matches: int = 0
    samples: int = 0

    def summary(self):
        return dict(axis=self.axis, samples=self.samples or len(self.offsets), matches=self.matches, cuts=len(self.cuts),
                    fallback=self.reason, feature_matches=self.feature_matches,
                    composition='stacked' if self.panel else 'fit' if self.reason else 'follow')


def track(frames, mode='smooth', point=None, aspect=9/16, *, cut_times=(), detect_objects=False):
    """Choose one persistent motion region, then smooth only within each shot."""
    frames = iter(frames)
    first = next(frames, None)
    if first is None:
        return Path('x', [], [], 0, 'No usable frames')
    h, w = first.shape
    horizontal = w/h >= aspect
    axis = 'x' if horizontal else 'y'
    span = w if horizontal else h
    visible = h*aspect if horizontal else w/aspect
    if span - visible < 3:
        return Path(axis, [], [], 0, 'Already vertical' if aspect<1 else 'Already widescreen')
    graphics, spread, probes = [], 0, 0
    feature_matches = 0
    prev = cv.GaussianBlur(first, (5, 5), 0)
    dims = np.array([w, h], dtype=float)
    pos = patch = None
    if point is not None:
        pos = np.rint(np.array(point) * (dims-1))
        side = min(min(h,w)//2*2-1, 2*max(9, round(min(h,w)*.11))+1)
        if side >= 5:
            patch = cv.getRectSubPix(prev, (side, side), tuple(pos))
            if patch.std() < 5:
                patch = None
    velocity = np.zeros(2)
    centers, cuts = [pos], []
    misses = matches = 0
    quick = mode == 'action'
    expected = {round(t*RATE) for t in cut_times}
    for frame in frames:
        if frame.shape != first.shape:
            return Path(axis, [], [], 0, 'Frame size changed')
        if detect_objects and point is None and len(centers)%3==1:
            probes += 1
            graphic = graphic_region(frame)
            if graphic:
                graphics.append(graphic)
            elif separated_subjects(frame,horizontal,visible):
                spread += 1
        current = cv.GaussianBlur(frame, (5, 5), 0)
        shift = background_shift(prev, current)
        candidates, cut = moving_regions(prev, current, shift)
        previous, prev = prev, current
        # The low-resolution scan can be a few samples away from the actual edit.
        if cut:
            expected.difference_update(range(len(centers)-2,len(centers)+3))
        if cut or len(centers) in expected:
            misses = 0
            if cuts and len(centers)-cuts[-1]<=2:
                cuts[-1]=len(centers)
            else:
                cuts.append(len(centers))
            pos = patch = None
            velocity[:] = 0
            centers.append(None)
            continue
        predicted = np.clip(pos + velocity + shift, 0, dims-1) if pos is not None else dims/2
        target = match_patch(current, patch, predicted) if patch is not None else None
        if pos is not None and (patch is not None or detect_objects):
            flowed = follow_features(previous,current,pos)
            if flowed is not None and np.linalg.norm(flowed-predicted)<visible*.45:
                if target is not None and np.linalg.norm(target-flowed)<visible*.12:
                    target = .75*target+.25*flowed
                    feature_matches += 1
                elif target is None and (patch is not None or not candidates or
                        any(np.linalg.norm(c-flowed)<visible*.24 for c,_ in candidates)):
                    target = np.clip(flowed,0,dims-1)
                    feature_matches += 1
        if detect_objects and target is None and not candidates and patch is None:
            candidates = foreground_objects(current)
        if target is None and candidates:
            def weight(item):
                center, strength = item
                distance = np.linalg.norm((center-predicted)/dims)
                # Prefer a continuing trajectory over a sudden distant distraction.
                radius = (.21 if quick else .14) if pos is not None else .65
                return math.sqrt(strength) / (1 + (distance/radius)**2)
            candidate, _ = max(candidates, key=weight)
            if pos is None or misses >= RATE or np.linalg.norm((candidate-predicted)/dims) < (.32 if quick else .21):
                target = candidate
        if target is None:
            misses += 1
            velocity *= .38
            if pos is not None:
                pos = np.clip(pos + shift + velocity, 0, dims-1)
        else:
            if pos is not None:
                velocity = .55*velocity + .45*(target-pos-shift)
            pos = target
            misses = 0
            matches += 1
        centers.append(pos)
    # Only stack a graphic when it stays on one side through the clip.
    # For other wide layouts retain every pixel, including competing subjects.
    if probes>=3 and len(graphics)>=probes*.25:
        sides = {g[0] for g in graphics}
        if (aspect<1 and w/h>1.45 and len(graphics)>=probes*.78 and
                len(sides)==1 and 'wide' not in sides and len(cuts)<=2):
            edge = min(.5,max(g[1] for g in graphics)+.035)
            top = max(0., min(g[2] for g in graphics)-.065)
            return Path(axis,[],cuts,matches,panel=(graphics[0][0],edge,top),feature_matches=feature_matches,samples=len(centers))
        return Path(axis,[],cuts,matches,'Wide graphics')
    if probes>=3 and spread>=probes*.4:
        return Path(axis,[],cuts,matches,'Multiple subjects')
    if point is None and matches < max(3, len(centers)*.1):
        return Path(axis, [], cuts, matches, 'No distinct subject' if detect_objects else 'No persistent motion')
    offsets = []
    for lo, hi in zip([0]+cuts, cuts+[len(centers)]):
        values = [v[0 if horizontal else 1] if v is not None else np.nan for v in centers[lo:hi]]
        good = np.flatnonzero(np.isfinite(values))
        if not len(good):
            offsets.extend([.5]*len(values))
            continue
        # Look ahead to the first movement in the shot, instead of panning in from center.
        values = np.interp(np.arange(len(values)), good, np.array(values)[good])
        radius = 2 if quick else 4
        kernel = np.hanning(2*radius+3)[1:-1]
        smooth = np.convolve(np.pad(values, radius, mode='edge'), kernel/kernel.sum(), 'valid')
        last = smooth[0]
        for target, actual in zip(smooth, values):
            if abs(target-last) < visible*.018:
                target = last
            limit = visible * (.33 if quick else .17)
            last += float(np.clip(target-last, -limit, limit))
            last = float(np.clip(last, actual-visible*.31, actual+visible*.31))
            offsets.append(float(np.clip((last-visible/2)/(span-visible), 0, 1)))
    return Path(axis, offsets, cuts, matches, feature_matches=feature_matches)


def crop_graph(path, folder, width=720, height=1280):
    """Interpolate small numeric crop updates. FFmpeg retains source timestamps and audio."""
    if path.panel:
        side,edge,top = path.panel
        # Preserve the opposite half at full height. Overlap the seam for headroom.
        x = '0' if side=='left' else 'iw-ow'
        speaker = 'iw-ow' if side=='left' else '0'
        split = 2*round(height*.43/2)
        return ('[0:v:0]split[card][subject];'
                f'[card]crop=w=trunc(iw*{edge}/2)*2:h=trunc(ih*.62/2)*2:x={x}:y=ih*{top},'
                f'{framing.scale(width,split)},pad={width}:{split}:(ow-iw)/2:(oh-ih)/2:color=0x121418[top];'
                f'[subject]crop=w=trunc(iw*{1-edge+.025}/2)*2:h=ih:x={speaker}:y=0,'
                f'{framing.scale(width,height-split)},pad={width}:{height-split}:(ow-iw)/2:(oh-ih)/2:color=0x121418[bottom];'
                '[top][bottom]vstack,setsar=1[v]')
    if path.reason in ('Already vertical','Already widescreen'):
        return f'[0:v:0]scale={width}:{height},setsar=1[v]'
    if not path.offsets:
        return framing.full_frame(width,height)
    expr = '(iw-ow)'  if path.axis == 'x' else '(ih-oh)'
    cuts = set(path.cuts)
    values = path.offsets
    def position(i):
        return f'{expr}*{i:.6f}'
    with (folder/'pan.txt').open('w', encoding='ascii') as commands:
        for i, (a, b) in enumerate(zip(values, values[1:])):
            if a == b:
                continue
            for j in range(1, 7):
                if i+1 in cuts and j < 6:
                    continue
                t = (i+j/6)/RATE
                value = a+(b-a)*j/6
                commands.write(f'{t:.6f} crop@follow {path.axis} {position(value)};\n')
    commands = 'sendcmd=f=pan.txt,' if (folder/'pan.txt').stat().st_size else ''
    # Crop first so 1080p portrait exports never upscale an entire wide frame.
    return (f"[0:v:0]{commands}crop@follow=w='max(2,2*floor(min(iw,ih*{width}/{height}/sar)/2))':"
            f"h='max(2,2*floor(min(ih,iw*{height}/{width}*sar)/2))':"
            f"{path.axis}={position(values[0])},scale={width}:{height},setsar=1[v]")
