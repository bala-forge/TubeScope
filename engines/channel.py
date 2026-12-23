"""Session-only YouTube channel observations. Never publishes or edits automatically."""
from collections import deque
from threading import Condition, Thread
import time

from .media import explain


def number(row, key):
    return int(row[key]) if row.get(key) is not None else None


def read_channel(yt):
    channels = yt.channels().list(part='snippet,statistics,contentDetails',mine=True).execute()['items']
    if not channels:
        raise ValueError('No YouTube channel found for this login.')
    channel = channels[0]
    stats = channel.get('statistics',{})
    summary = dict(id=channel['id'],title=channel['snippet']['title'],
                   views=number(stats,'viewCount'), videos=number(stats,'videoCount'),
                   subscribers=None if stats.get('hiddenSubscriberCount') else number(stats,'subscriberCount'))
    playlist = channel['contentDetails']['relatedPlaylists']['uploads']
    recent = yt.playlistItems().list(part='contentDetails',playlistId=playlist,maxResults=30).execute()
    ids = [v['contentDetails']['videoId'] for v in recent.get('items',[])]
    warning = ''
    try:
        streams = yt.liveBroadcasts().list(part='id',broadcastStatus='active',broadcastType='all',
                                           maxResults=20).execute()
        ids = list(dict.fromkeys([b['id'] for b in streams.get('items',[])]+ids))
    except Exception as exc:
        warning = ('YouTube reports live streaming is disabled for this channel.' if 'liveStreamingNotEnabled' in explain(exc)
                   else 'Broadcast list unavailable. Checking live status on recent uploads only.')
    rows = []
    if ids:
        videos = yt.videos().list(part='snippet,statistics,status,liveStreamingDetails',
                                  id=','.join(ids)).execute()
        for video in videos.get('items',[]):
            snippet = video['snippet']
            if snippet.get('channelId')!=channel['id']:
                continue
            status = video.get('status',{})
            stats = video.get('statistics',{})
            stream = video.get('liveStreamingDetails',{})
            images = snippet.get('thumbnails',{})
            rows.append(dict(video_id=video['id'],title=snippet['title'],published=snippet.get('publishedAt'),
                thumbnail=next((images[k]['url'] for k in ('medium','default','high') if k in images),''),
                views=number(stats,'viewCount'), likes=number(stats,'likeCount'), comments=number(stats,'commentCount'),
                visibility=status.get('privacyStatus'), scheduled=status.get('publishAt'),
                broadcast=snippet.get('liveBroadcastContent','none'), concurrent=number(stream,'concurrentViewers'),
                processing=status.get('uploadStatus')))
    rows.sort(key=lambda row:(row['broadcast']=='live',row['published'] or ''),reverse=True)
    return dict(account=summary,items=rows,updated=int(time.time()),warning=warning)


def compare(previous, current):
    """Only compare readings from the same channel. Unknown metrics stay unknown."""
    current['events'] = []
    current['change'] = {}
    if not previous or previous['account']['id']!=current['account']['id']:
        return []
    current['since'] = previous['updated']
    for key in ('views','subscribers','videos'):
        a,b = previous['account'].get(key),current['account'].get(key)
        if a is not None and b is not None:
            current['change'][key] = b-a
    lookup = {v['video_id']:v for v in previous['items']}
    new = []
    for video in current['items']:
        old = lookup.get(video['video_id'])
        if old:
            for key in ('views','likes','comments'):
                if video.get(key) is not None and old.get(key) is not None:
                    video[key+'_change'] = video[key]-old[key]
        if video['broadcast']=='live' and (not old or old['broadcast']!='live'):
            event='Live now'
        elif video['processing'] in ('failed','rejected') and (not old or old['processing']!=video['processing']):
            event='Upload needs attention'
        elif old and old.get('visibility')!=video['visibility']:
            event='Visibility changed to '+str(video['visibility'])
        elif not old:
            event='New in recent uploads'
        elif video.get('comments_change',0)>0:
            event=f"+{video['comments_change']} comments"
        else:
            event=None
        if event:
            current['events'].append(dict(at=current['updated'],label=event,id=video['video_id'],title=video['title']))
        if (video['visibility']=='public' and video['processing']=='processed' and video['broadcast']=='none'
                and (not old or old['visibility']!='public' or old['processing']!='processed' or old['broadcast']!='none')):
            new.append(video['video_id'])
    return new


class Monitor:
    """One shared timer per dashboard server. Closing a browser tab does not add a second timer."""
    def __init__(self, fetch, backup):
        self.fetch = fetch
        self.backup = backup
        self.lock = Condition()
        self.thread = None
        self.minutes = 10
        self.generation = 0
        self.checking = False
        self.snapshot = None
        self.error = ''
        self.due = 0
        self.backup_channel = None
        self.events = deque(maxlen=40)
        self.samples = deque(maxlen=300)

    def reset(self):
        with self.lock:
            self.generation += 1
            self.snapshot = self.backup_channel = None
            self.error = ''
            self.events.clear()
            self.samples.clear()
            self.due = 0
            self.lock.notify_all()

    def configure(self, minutes=None, backup=None, refresh=False):
        with self.lock:
            if minutes is not None:
                if type(minutes) is not int or minutes not in (0,5,10,30,60):
                    raise ValueError('Choose a supported check interval.')
                self.minutes = minutes
                if not minutes:
                    self.backup_channel = None
                self.due = 0
            if backup is not None:
                if type(backup) is not bool or (backup and (not self.snapshot or not self.minutes or self.error)):
                    raise ValueError('Refresh the connected channel and enable monitoring first.')
                self.backup_channel = self.snapshot['account']['id'] if backup else None
            if refresh and not self.checking:
                self.due = 0
            if not self.thread:
                self.thread = Thread(target=self.run,daemon=True,name='channel-monitor')
                self.thread.start()
            self.lock.notify_all()

    def state(self):
        with self.lock:
            return dict(data=self.snapshot,events=list(self.events),history=list(self.samples),
                        minutes=self.minutes,checking=self.checking,error=self.error,
                        next_check=int(self.due) if self.minutes else None,backup=bool(self.backup_channel))

    def observe(self, current):
        previous = self.snapshot
        if previous and previous['account']['id']!=current['account']['id']:
            self.samples.clear()
            self.events.clear()
            self.backup_channel = None
        new = compare(previous,current)
        self.snapshot = current
        self.error = ''
        self.events.extendleft(current['events'])
        now = current['updated']
        while self.samples and self.samples[0]['at'] < now-86400:
            self.samples.popleft()
        point = dict(at=now,views=current['account']['views'],subscribers=current['account']['subscribers'])
        if self.samples and now-self.samples[-1]['at'] < 60 and len(self.samples)>1:
            self.samples[-1]=point
        else:
            self.samples.append(point)
        if new and self.backup_channel==current['account']['id']:
            try:
                self.backup(new)
            except Exception as exc:
                self.events.appendleft(dict(at=now,label='Backup skipped',id='',title=explain(exc)))

    def run(self):
        while True:
            with self.lock:
                if not self.minutes or self.due>time.time():
                    self.lock.wait(timeout=max(.5,self.due-time.time()) if self.minutes else None)
                    continue
                generation=self.generation
                self.checking=True
            try:
                reading=self.fetch()
                with self.lock:
                    if generation==self.generation and self.minutes:
                        self.observe(reading)
            except Exception as error:
                with self.lock:
                    if generation==self.generation:
                        self.error=explain(error)
            finally:
                with self.lock:
                    self.checking=False
                    if generation==self.generation:
                        self.due=time.time()+60*self.minutes


def editable(yt,channel_id,video_id):
    """Recheck ownership with the current Google login on each read and write."""
    accounts=yt.channels().list(part='id',mine=True).execute().get('items',[])
    if not accounts or accounts[0]['id']!=channel_id:
        raise ValueError('The connected channel changed. Refresh the channel first.')
    items=yt.videos().list(part='snippet',id=video_id).execute().get('items',[])
    if not items or items[0]['snippet'].get('channelId')!=channel_id:
        raise ValueError('Choose a video owned by the connected channel.')
    item=items[0]
    snippet=item['snippet']
    return dict(id=video_id,channel=channel_id,etag=item['etag'],title=snippet['title'],
                description=snippet.get('description',''),tags=snippet.get('tags',[]),
                categoryId=snippet['categoryId'],defaultLanguage=snippet.get('defaultLanguage'))


def update_video(yt,body):
    current=editable(yt,body['channel'],body['id'])
    if not current['etag'] or current['etag']!=body.get('etag'):
        raise ValueError('This video changed after you opened it. Reopen the editor to review the latest details.')
    title,desc,tags=body.get('title'),body.get('description'),body.get('tags')
    if (not isinstance(title,str) or not 1<=len(title.strip())<=100 or not isinstance(desc,str)
            or len(desc.encode())>5000 or any(c in title+desc for c in '<>') or not isinstance(tags,list)
            or not all(isinstance(t,str) and t.strip() and not any(c in t for c in '<>') for t in tags)
            or sum(len(t)+(2 if ' ' in t else 0) for t in tags)+max(0,len(tags)-1)>500):
        raise ValueError('Check the title, description and tags against YouTube limits.')
    snippet=dict(title=title.strip(),description=desc,tags=tags,categoryId=current['categoryId'])
    if current['defaultLanguage']:
        snippet['defaultLanguage']=current['defaultLanguage']
    request=yt.videos().update(part='snippet',body={'id':current['id'],'snippet':snippet})
    request.headers['If-Match']=current['etag']
    result=request.execute(num_retries=0)
    if result.get('id')!=current['id']:
        raise ValueError('Could not verify the result. Check YouTube Studio before retrying.')
    return result['id']
