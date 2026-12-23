"""Public YouTube watchlist. Store IDs and read markers, never OAuth data or private uploads."""
from datetime import datetime
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from urllib.parse import unquote, urlsplit

from .media import explain
from .channel import number

ID = re.compile(r'UC[A-Za-z0-9_-]{22}')
VIDEO = re.compile(r'[A-Za-z0-9_-]{11}')
LIMIT = 32


def lookup(value):
    text = value.strip()
    if text.startswith(('www.youtube.com/', 'youtube.com/', 'm.youtube.com/')):
        text = 'https://' + text
    if '://' in text:
        url = urlsplit(text)
        if url.scheme not in ('http','https') or url.hostname not in ('youtube.com','www.youtube.com','m.youtube.com'):
            raise ValueError('Enter a YouTube channel URL, @handle or channel ID.')
        parts = unquote(url.path).strip('/').split('/')
        if parts[0].startswith('@'):
            text = parts[0]
        elif len(parts)>=2 and parts[0]=='channel' and ID.fullmatch(parts[1]):
            text = parts[1]
        elif len(parts)>=2 and parts[0]=='user' and re.fullmatch(r'[\w.-]{1,100}',parts[1]):
            return {'forUsername':parts[1]}
        else:
            raise ValueError('Use the channel’s @handle or /channel/ URL.')
    if ID.fullmatch(text):
        return {'id':text}
    if re.fullmatch(r'@?[^\s/@?#:&]{1,100}',text):
        return {'forHandle':text.lstrip('@')}
    raise ValueError('Enter one handle or channel URL per line.')


def summary(row):
    details = row['snippet']
    stats = row.get('statistics',{})
    thumbs = details.get('thumbnails',{})
    return dict(id=row['id'],title=details['title'],handle=details.get('customUrl',''),
                thumbnail=thumbs.get('default',{}).get('url',''),
                uploads=row['contentDetails']['relatedPlaylists']['uploads'],
                subscribers=None if stats.get('hiddenSubscriberCount') else number(stats,'subscriberCount'),
                views=number(stats,'viewCount'),videos=number(stats,'videoCount'))


def resolve(yt, value):
    data=yt.channels().list(part='snippet,contentDetails,statistics',**lookup(value)).execute()
    if not data.get('items'):
        raise ValueError('Channel not found. Check the @handle or channel ID.')
    return summary(data['items'][0])


def recording(video, now):
    snippet=video['snippet']
    status=video['status']
    stats=video.get('statistics',{})
    thumbs=snippet.get('thumbnails',{})
    date=int(datetime.fromisoformat(snippet['publishedAt'].replace('Z','+00:00')).timestamp())
    views=number(stats,'viewCount')
    match=re.fullmatch(r'PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?',video.get('contentDetails',{}).get('duration',''))
    duration=sum(int(n or 0)*s for n,s in zip(match.groups(),(3600,60,1))) if match else None
    return dict(video_id=video['id'],channel_id=snippet['channelId'],channel=snippet['channelTitle'],
                title=snippet['title'],published_at=date,views=views,likes=number(stats,'likeCount'),
                comments=number(stats,'commentCount'),license=status.get('license'),
                broadcast=snippet.get('liveBroadcastContent','none'),
                concurrent=number(video.get('liveStreamingDetails',{}),'concurrentViewers'),
                thumbnail=next((thumbs[k]['url'] for k in ('medium','high','default') if k in thumbs),''),
                duration=duration,vph=round(views/max(1,(now-date)/3600)) if views is not None else None)


FEEDS={'video':'UULF','short':'UUSH'}


def page_info(page):
    return dict(next=page.get('nextPageToken'),total=page.get('pageInfo',{}).get('totalResults'))


def history(yt,key,kind,token):
    page=yt.playlistItems().list(part='contentDetails',playlistId=FEEDS[kind]+key[2:],
                                maxResults=25,pageToken=token).execute()
    ids=[v['contentDetails']['videoId'] for v in page.get('items',[])]
    rows=[]
    if ids:
        result=yt.videos().list(part='snippet,status,statistics,contentDetails,liveStreamingDetails',
                                id=','.join(ids)).execute()
        now=int(time.time())
        for v in result.get('items',[]):
            if v.get('status',{}).get('privacyStatus')=='public' and v['snippet']['channelId']==key:
                rows.append(dict(recording(v,now),media_type=kind))
    rows.sort(key=lambda v:v['published_at'],reverse=True)
    return dict(items=rows,**page_info(page))


def collect(yt, ids):
    """Batch statistics, isolate playlist failures and keep only public results."""
    data=yt.channels().list(part='snippet,contentDetails,statistics',id=','.join(ids),maxResults=50).execute()
    channels={v['id']:summary(v) for v in data['items']}
    playlists,errors,formats={},{},{}
    def playlist(pid,kind=None):
        page=yt.playlistItems().list(part='contentDetails',playlistId=pid,maxResults=25).execute()
        if kind:
            channels[key]['feeds'][kind]=page_info(page)
        return [row['contentDetails']['videoId'] for row in page.get('items',[])]
    for key in ids:
        if key not in channels:
            errors[key]='Channel unavailable.'
            continue
        try:
            # The combined feed includes streams and may update before the format feeds.
            playlists[key]=playlist(channels[key]['uploads'])
        except Exception as error:
            errors[key]=explain(error)
            continue
        channels[key]['feeds']={}
        for kind,prefix in FEEDS.items():
            try:
                group=playlist(prefix+key[2:],kind)
            except Exception as exc:
                if getattr(getattr(exc,'resp',None),'status',None)!=404:
                    channels[key]['feeds'][kind]={'error':explain(exc)}
                continue
            formats.update(dict.fromkeys(group,kind))
            playlists[key]=list(dict.fromkeys(playlists[key]+group))
    videos={}
    keys=list(dict.fromkeys(i for group in playlists.values() for i in group))
    now=int(time.time())
    for i in range(0,len(keys),50):
        chunk=keys[i:i+50]
        try:
            result=yt.videos().list(part='snippet,status,statistics,contentDetails,liveStreamingDetails',
                                    id=','.join(chunk)).execute()
            for item in result.get('items',[]):
                if item.get('status',{}).get('privacyStatus')=='public':
                    video=recording(item,now)
                    kind=formats.get(item['id'])
                    if video['broadcast']!='none' or (video['duration'] or 0)>180:
                        kind='video'
                    if not kind:
                        video['estimated']=True
                        kind='short' if re.search(r'#shorts?\b',video['title'],re.I) else 'video'
                    video['media_type']=kind
                    videos[item['id']]=video
        except Exception as error:
            for key,entries in playlists.items():
                if set(entries).intersection(chunk):
                    errors[key]=explain(error)
    results={}
    for key, entries in playlists.items():
        if key in errors:
            continue
        rows=[videos[i] for i in entries if i in videos and videos[i]['channel_id']==key]
        rows.sort(key=lambda v:v['published_at'],reverse=True)
        results[key]=dict(**channels[key],items=rows,updated=now)
    return results,errors


class Watchlist:
    def __init__(self,path,service):
        self.path=Path(path)
        self.service=service
        self.lock=threading.Condition()
        self.thread=None
        self.channels={}
        self.markers={}
        self.minutes=15
        self.auto_since=0
        self.on_new=None
        self.due=0
        self.running=False
        self.error=''
        self.version=0
        try:
            data=json.loads(self.path.read_text(encoding='utf8'))
            if data.get('minutes') in (0,3,5,10,15,30,60):
                self.minutes=data['minutes']
                if self.minutes:
                    self.auto_since=int(data.get('auto_since',0))
            for k,v in data['channels'].items():
                if ID.fullmatch(k) and isinstance(v,dict):
                    self.markers[k]=v
                    self.channels[k]=dict(id=k,title=v.get('title',k),items=[])
        except FileNotFoundError:
            pass
        except (KeyError,ValueError,AttributeError,OSError):
            self.error='Unable to read the saved ROI list.'

    def save(self):
        with tempfile.NamedTemporaryFile('w',dir=self.path.parent,delete=False,encoding='utf8') as f:
            json.dump(dict(channels=self.markers,minutes=self.minutes,auto_since=self.auto_since),f,ensure_ascii=False)
        os.replace(f.name,self.path)

    def start(self):
        with self.lock:
            if self.channels and self.thread is None:
                self.thread=threading.Thread(target=self.run,name='roi-public-channels',daemon=True)
                self.thread.start()

    def change(self,body):
        action=body.get('action')
        if action=='add':
            values=body.get('channels')
            if (not isinstance(values,list) or not 1<=len(values)<=LIMIT
                    or not all(isinstance(v,str) and 0<len(v.strip())<500 for v in values)):
                raise ValueError('Enter one channel per line, up to 32.')
            yt=self.service()
            additions={}
            for value in dict.fromkeys(values):
                record=resolve(yt,value)
                additions[record['id']]=record
        with self.lock:
            key=body.get('id')
            if action=='add':
                if len(set(self.channels)|set(additions))>LIMIT:
                    raise ValueError('Monitor up to 32 channels at a time.')
                for k,row in additions.items():
                    self.channels.setdefault(k,dict(**row,items=[]))
                    self.markers.setdefault(k,dict(title=row['title'],unread=[]))
            elif action=='remove' and isinstance(key,str) and key in self.channels:
                self.channels.pop(key)
                self.markers.pop(key)
            elif action=='read' and (key is None or isinstance(key,str) and key in self.markers):
                for k,v in self.markers.items():
                    if key is None or key==k:
                        v['unread']=[]
            elif action=='interval' and type(body.get('minutes')) is int and body['minutes'] in (0,3,5,10,15,30,60):
                self.minutes=body['minutes']
                if not self.minutes:
                    self.auto_since=0
            elif action=='auto' and type(body.get('enabled')) is bool:
                self.auto_since=int(time.time()) if body['enabled'] else 0
                if self.auto_since:
                    self.minutes=3
            elif action!='refresh':
                raise ValueError('Invalid watchlist action.')
            self.save()
            if action!='read':
                self.version+=1
                self.due=0
                if not self.minutes and action in ('refresh','add'):
                    self.due=-1
                self.lock.notify_all()
        self.start()

    def accept(self,results,errors):
        events=[]
        for key,message in errors.items():
            self.channels[key]=dict(self.channels[key],error=message)
        for key,row in results.items():
            marker=self.markers[key]
            seen=set(marker.get('seen',[]))
            unread=set(marker.get('unread',[]))
            previous=self.channels[key]
            old={v['video_id']:v for v in previous['items']}
            elapsed=row['updated']-previous.get('updated',row['updated'])
            for video in row['items']:
                vid=video['video_id']
                if ('seen' in marker and vid not in seen and video['published_at']>=marker.get('latest',0)
                        and video['broadcast']!='upcoming'):
                    unread.add(vid)
                    if (self.auto_since and video['published_at']>=self.auto_since
                            and video['broadcast']=='none' and self.on_new):
                        events.append((key,vid,self.auto_since))
                before=old.get(vid,{}).get('views')
                if elapsed>=60 and before is not None and video['views'] is not None and video['views']>=before:
                    video.update(gained=video['views']-before,seconds=elapsed)
            current=[v['video_id'] for v in row['items'] if v['broadcast']!='upcoming']
            marker.update(title=row['title'],seen=list(dict.fromkeys(current+marker.get('seen',[])))[:150],
                          latest=max([marker.get('latest',0)]+[v['published_at'] for v in row['items'] if v['broadcast']!='upcoming']),
                          unread=[i for i in current if i in unread])
            self.channels[key]=row
        self.save()
        for event in reversed(events):
            self.on_new(*event)

    def run(self):
        while True:
            with self.lock:
                if not self.channels or (not self.minutes and self.due!=-1):
                    self.lock.wait()
                    continue
                if self.due>time.time():
                    self.lock.wait(self.due-time.time())
                    continue
                version=self.version
                ids=list(self.channels)
                self.running=True
            try:
                readings=collect(self.service(),ids)
                with self.lock:
                    if version==self.version:
                        self.accept(*readings)
                        self.error=''
            except Exception as exc:
                with self.lock:
                    self.error=explain(exc)
            finally:
                with self.lock:
                    self.running=False
                    if self.version==version:
                        self.due=time.time()+self.minutes*60 if self.minutes else 0

    def state(self):
        with self.lock:
            rows=[dict(row,unread=list(self.markers[k].get('unread',[]))) for k,row in self.channels.items()]
            rows.sort(key=lambda r:max((v['published_at'] for v in r['items'] if v['broadcast']!='upcoming'),default=0),reverse=True)
            return dict(channels=rows,auto_since=self.auto_since,minutes=self.minutes,checking=self.running or bool(rows and self.due<=0 and (self.minutes or self.due==-1)),
                        next_check=int(self.due) if self.due>0 else None,error=self.error)


def draft(video, source_handle, destination, replace=False):
    """Prepare editable metadata without changing the archive or original credits."""
    s=video['snippet']
    source=s['channelTitle']
    target=destination['title']
    cc=video['status'].get('license')=='creativeCommon'
    aliases=[source]
    if source_handle.startswith('@'):
        aliases.append(source_handle)
    tokens=re.compile(r'(?<![\w@])(?:'+'|'.join(re.escape(v) for v in sorted(aliases,key=len,reverse=True))+r')(?!\w)',re.I)
    def substitute(text):
        if not replace:
            return text
        def edit(match):
            return (destination.get('handle') or target) if match[0].startswith('@') else target
        # Keep source links, handles inside URLs, email addresses and attribution lines intact.
        return '\n'.join(line if re.search(r'https?://|www\.|\S+@\S+|©|credit|attribution|licen[cs]e|copyright|^source\b',line,re.I)
                         else tokens.sub(edit,line) for line in text.split('\n'))
    title=substitute(s['title'])
    tags=[substitute(tag) for tag in s.get('tags',[])]
    description=substitute(s.get('description','')).strip()
    credit=''
    if cc and s['channelId']!=destination['id']:
        credit=(f"Source: {s['title']} — {source}\nhttps://www.youtube.com/watch?v={video['id']}\n"
                "Creative Commons Attribution (CC BY) · https://creativecommons.org/licenses/by/4.0/\n"
                f"Shared by {target}. Original footage. Listing details adapted.")
        description=(description+'\n\n'+credit).strip()
    return dict(video_id=video['id'],title=title,description=description,tags=', '.join(tags),
                source=source,original_title=s['title'],channel_id=s['channelId'],license=video['status'].get('license'),
                credit=credit,account=destination['id'],destination=target,created=int(time.time()))


class Drafts:
    def __init__(self,path):
        self.path=Path(path)
        self.lock=threading.Lock()

    def read(self):
        try:
            return json.loads(self.path.read_text(encoding='utf8'))
        except FileNotFoundError:
            return {}

    def update(self,video_id,record=None):
        with self.lock:
            rows=self.read()
            if record is None:
                rows.pop(video_id,None)
            else:
                rows[video_id]=record
            with tempfile.NamedTemporaryFile('w',dir=self.path.parent,delete=False,encoding='utf8') as tmp:
                json.dump(rows,tmp,ensure_ascii=False)
            os.replace(tmp.name,self.path)
