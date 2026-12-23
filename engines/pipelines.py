"""Independent in-memory FIFO lanes. A worker owns only its own progress."""
from collections import deque
from functools import partial
import os
import threading
import uuid

from .media import explain


class Pipelines:
    def __init__(self, state, log):
        self.state = state
        self.log = log
        self.lock = threading.RLock()
        self.local = threading.local()

    def current(self):
        return getattr(self.local, 'row', self.state)

    def changed(self):
        with self.lock:
            self.state['revision'] = self.state.get('revision', 0) + 1

    def failure(self, label, error):
        message = f'{label} · {explain(error)}'
        row = self.current()
        row['errors'] = row.get('errors', 0) + 1
        row['last_error'] = message
        self.log('[ERROR] ' + message)

    def reserved(self, folder):
        return any(folder in entry[0]['reserved'] for entry in self.state.get('_lanes',{}).get('upload',()))

    def submit(self, kind, worker, args):
        with self.lock:
            lanes = self.state.setdefault('_lanes', {})
            if self.state['busy'] and not lanes:
                return {'error':'Another operation is running.'}, 409
            if len(lanes.get(kind,())) >= 30:
                return {'error':'Queue full. Wait for a job to finish.'}, 409
            folders = []
            if kind == 'upload':
                folders = args[0] if isinstance(args[0],list) else [args[0]]
                if any(self.reserved(f) for f in folders):
                    return {'error':'This video is already in the upload queue.'}, 409
            previous_root = self.state['backup_dir']
            if kind == 'download':
                if (lanes or self.state.get('_imports')) and os.path.realpath(args[1]) != os.path.realpath(previous_root):
                    return {'error':'Keep the same library while processing videos.'}, 409
                self.state['backup_dir'] = args[1]
            queue = lanes.setdefault(kind, deque())
            row = dict(id=uuid.uuid4().hex, kind=kind, reserved=folders, progress=0,
                       errors=0, status_text='Queued' if queue else 'Starting '+kind)
            queue.append((row,worker,args))
            self.state['busy'] = True
            if len(queue)==1:
                try:
                    threading.Thread(target=partial(self._run,kind), args=args, daemon=True).start()
                except RuntimeError:
                    del lanes[kind]
                    self.state.update(busy=bool(lanes), backup_dir=previous_root)
                    return {'error':'Could not start worker.'}, 503
            self.log(f'[QUEUE] {kind.title()} · position {len(queue)}')
            return {'ok':True, 'id':row['id'], 'position':len(queue)}, 200

    def _run(self, kind, *args):
        while True:
            with self.lock:
                lanes = self.state['_lanes']
                queue = lanes[kind]
                row, worker, _ = queue[0]
                self.local.row = row
            try:
                worker(*args)
            except Exception as error:
                self.failure(kind.title(), error)
                row['status_text'] = kind.title() + ' failed'
            finally:
                del self.local.row
            with self.lock:
                queue.popleft()
                self.state.setdefault('completed',{})[kind] = self._public(row)
                if kind in ('download', 'shorts', 'upload'):
                    folders = (row.get('clips', {}).get('folders', []) if kind == 'shorts'
                               else [r['folder'] for r in row.get('results', []) if r.get('folder')])
                    history = self.state.setdefault('_outputs', {})
                    history[row['id']] = dict(folders=folders, errors=row['errors'],
                                              uploaded=[r['uploaded_id'] for r in row.get('results',[]) if r.get('uploaded_id')],
                                              message=row.get('last_error', ''))
                    if len(history) > 60:
                        del history[next(iter(history))]
                if 'clips' in row:
                    self.state['clips'] = row['clips']
                self.state.update(task='idle', status_text=row['status_text'], progress=row['progress'])
                if not queue:
                    del lanes[kind]
                    self.state['busy'] = bool(lanes)
                    return
                args = queue[0][2]

    @staticmethod
    def _public(row):
        output = {k:row[k] for k in ('id','kind','progress','status_text','last_error','errors','prefetch') if k in row}

        if 'results' in row:
            output['results'] = list(row['results'])
        return output

    def snapshot(self):
        with self.lock:
            result = {k:v for k,v in self.state.items() if not k.startswith('_')}
            result['logs'] = list(result['logs'])
            result['completed'] = dict(result.get('completed',{}))
            jobs = {kind:dict(self._public(q[0][0]),queued=len(q)-1) for kind,q in self.state.get('_lanes',{}).items()}
            result['jobs'] = jobs
            result['pending_ids'] = [row['id'] for queue in self.state.get('_lanes', {}).values()
                                     for row, _, _ in queue]
            result['finished_ids'] = list(self.state.get('_outputs', {}))
            result['upload_folders'] = [folder for row,_,_ in self.state.get('_lanes',{}).get('upload',())
                                        for folder in row['reserved']]
            if jobs:
                first = next(iter(jobs.values()))
                label = first['status_text'] if len(jobs)==1 else ' · '.join(
                    f"{kind.title()} {int(job['progress'])}%" for kind,job in jobs.items())
                result.update(task=first['kind'], status_text=label,
                              progress=round(sum(job['progress'] for job in jobs.values())/len(jobs),1))
            return result
