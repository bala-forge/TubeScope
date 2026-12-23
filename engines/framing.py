"""Shared display geometry for FFmpeg, the library and upload preparation."""
from fractions import Fraction
import json
import subprocess

RATIOS = {'short': (9, 16), 'video': (16, 9)}


def probe(path):
    """Keep encoded dimensions separate from the orientation seen on a phone."""
    raw = subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=codec_name,width,height,sample_aspect_ratio:stream_side_data=rotation:stream_tags=rotate',
        '-of', 'json', str(path)
    ], stderr=subprocess.STDOUT, text=True, timeout=60)
    streams = json.loads(raw).get('streams') or []
    if not streams:
        raise ValueError('No video stream.')
    stream = streams[0]
    rotation = next((item['rotation'] for item in stream.get('side_data_list',[]) if 'rotation' in item),
                    stream.get('tags',{}).get('rotate',0))
    sar = stream.get('sample_aspect_ratio')
    pixel = Fraction(sar.replace(':','/')) if sar and sar not in ('N/A','0:1','0:0') else Fraction(1)
    return dict(codec=(stream.get('codec_name') or 'unknown').lower(),
                width=int(stream.get('width') or 0), height=int(stream.get('height') or 0),
                rotation=round(float(rotation)) % 360, pixel_ratio=float(pixel))


def display_size(info):
    w,h = round(info['width']*info.get('pixel_ratio',1)),info['height']
    return (h,w) if info.get('rotation',0) in (90,270) else (w,h)


def matches(info, kind):
    x,y = RATIOS[kind]
    w,h = info['width'],info['height']
    return (w>0 and h>0 and w*y==h*x and info.get('pixel_ratio',1)==1
            and not info.get('rotation',0))


def verify(path, kind, expected=None):
    info = probe(path)
    if expected and (info["width"], info["height"]) != expected:
        raise ValueError(f"Rendered dimensions must be {expected[0]} × {expected[1]} pixels.")
    if not matches(info,kind):
        x,y = RATIOS[kind]
        raise ValueError(f'Output did not pass the {x}:{y} framing check.')


def scale(width, height, cover=False):
    """Fit or fill using display aspect ratio, including non-square source pixels."""
    op, rounding = ('max','ceil') if cover else ('min','floor')
    w = f'{op}({width},2*{rounding}({height}*dar/2))'
    h = f'{op}({height},2*{rounding}({width}/dar/2))'
    return f"scale=w='max(2,{w})':h='max(2,{h})',setsar=1"


def full_frame(width, height):
    """Keep the complete foreground and fill unused space with a blurred backdrop."""
    bw,bh = width//2,height//2
    return ('[0:v:0]split=2[base][front];'
            f'[base]{scale(bw,bh,cover=True)},crop={bw}:{bh},boxblur=18:2,'
            f'eq=brightness=-0.16,scale={width}:{height}[bg];'
            f'[front]{scale(width,height)}[fg];'
            '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v]')
