import { createHash } from 'node:crypto'

export type BotSnapshotAction = { action: 'list' | 'create' } | { action: 'restore' | 'delete'; id: string }

export function parseBotSnapshotAction(value: unknown): BotSnapshotAction | null {
  if (!value || typeof value !== 'object') return null
  const { action, id } = value as Record<string, unknown>
  if (action === 'list' || action === 'create') return { action }
  return (action === 'restore' || action === 'delete') && typeof id === 'string' && /^[0-9a-f]{32}$/.test(id) ? { action, id } : null
}

export function botSnapshotStore(projectId: string, userId: string, workspaceId: string, botKey: string): string {
  const scope = createHash('sha256').update(JSON.stringify([projectId, userId, workspaceId, botKey])).digest('hex')
  return `/var/lib/openlink/bot-snapshots/${scope}`
}

export const BOT_PRIVATE_SNAPSHOT_SCRIPT = String.raw`
import ctypes
import fcntl
import json
import os
import re
import shutil
import signal
import stat
import sys
import tempfile
import time
import uuid

source, store, action, selected = sys.argv[1:]
directories = {'artifacts', 'pi-sessions', 'workspace'}
maximum_bytes = 256 * 1024 * 1024
maximum_snapshots = 20

class Refused(Exception):
    pass

def verify_directory(path):
    if os.path.realpath(path) != path or not stat.S_ISDIR(os.lstat(path).st_mode):
        raise Refused('invalid')

def open_directory(path):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open('/', flags)
    try:
        for name in path.strip('/').split('/'):
            next_fd = os.open(name, flags, dir_fd=fd)
            os.close(fd)
            fd = next_fd
        return fd
    except BaseException:
        os.close(fd)
        raise

def selected_entry(name):
    return name in directories or name.endswith('.jsonl')

def sync_directory(path):
    fd = open_directory(path)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def copy_entry(parent, name, dst, budget, allow_links=False):
    budget[1] += 1
    if budget[1] > 10000:
        raise Refused('limit')
    info = os.stat(name, dir_fd=parent, follow_symlinks=False)
    if info.st_dev != os.fstat(parent).st_dev:
        raise Refused('invalid')
    if stat.S_ISDIR(info.st_mode):
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        try:
            current = os.fstat(fd)
            if (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino):
                raise Refused('invalid')
            os.mkdir(dst, 0o700)
            for child in os.listdir(fd):
                copy_entry(fd, child, os.path.join(dst, child), budget, allow_links)
        finally:
            os.close(fd)
    elif stat.S_ISREG(info.st_mode):
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        with os.fdopen(fd, 'rb') as incoming:
            current = os.fstat(incoming.fileno())
            if not stat.S_ISREG(current.st_mode) or current.st_ino != info.st_ino or current.st_dev != info.st_dev:
                raise Refused('invalid')
            if current.st_nlink != 1 and not allow_links:
                raise Refused('invalid')
            budget[0] += current.st_size
            if budget[0] > maximum_bytes:
                raise Refused('limit')
            with open(dst, 'xb') as outgoing:
                remaining = current.st_size
                while remaining:
                    chunk = incoming.read(min(remaining, 1024 * 1024))
                    if not chunk:
                        raise Refused('invalid')
                    outgoing.write(chunk)
                    remaining -= len(chunk)
                saved = os.fstat(incoming.fileno())
                if saved.st_size != current.st_size or saved.st_mtime_ns != current.st_mtime_ns:
                    raise Refused('invalid')
                outgoing.flush()
                os.fsync(outgoing.fileno())
    elif allow_links and stat.S_ISLNK(info.st_mode):
        os.symlink(os.readlink(name, dir_fd=parent), dst)
        return
    else:
        raise Refused('invalid')
    os.chown(dst, info.st_uid, info.st_gid, follow_symlinks=False)
    os.chmod(dst, info.st_mode & 0o777, follow_symlinks=False)
    os.utime(dst, ns=(info.st_atime_ns, info.st_mtime_ns), follow_symlinks=False)

def copy_selected(parent, name, dst, budget):
    mode = os.stat(name, dir_fd=parent, follow_symlinks=False).st_mode
    if name in directories:
        if not stat.S_ISDIR(mode):
            raise Refused('invalid')
    elif not stat.S_ISREG(mode):
        raise Refused('invalid')
    copy_entry(parent, name, dst, budget)

def metadata(id):
    path = os.path.join(store, id)
    if not re.fullmatch(r'[0-9a-f]{32}', id) or not os.path.isdir(path):
        raise Refused('missing')
    verify_directory(path)
    with open(os.path.join(path, 'snapshot.json'), encoding='utf8') as data:
        info = json.load(data)
    if info.get('id') != id or not isinstance(info.get('createdAt'), int) or not isinstance(info.get('bytes'), int):
        raise Refused('invalid')
    return info

def snapshots():
    return sorted([metadata(id) for id in os.listdir(store) if re.fullmatch(r'[0-9a-f]{32}', id)],
        key=lambda item: item['createdAt'], reverse=True)

def create(before_restore=False):
    if len(snapshots()) >= maximum_snapshots:
        raise Refused('limit')
    verify_directory(source)
    id = uuid.uuid4().hex
    budget = [0, 0]
    with tempfile.TemporaryDirectory(prefix='.capture-', dir=store) as staging:
        data = os.path.join(staging, 'data')
        os.mkdir(data, 0o700)
        origin = open_directory(source)
        try:
            for name in os.listdir(origin):
                if selected_entry(name):
                    copy_selected(origin, name, os.path.join(data, name), budget)
        finally:
            os.close(origin)
        info = {'id': id, 'createdAt': time.time_ns() // 1000000, 'bytes': budget[0], 'beforeRestore': before_restore}
        with open(os.path.join(staging, 'snapshot.json'), 'x', encoding='utf8') as output:
            json.dump(info, output)
            output.flush()
            os.fsync(output.fileno())
        os.rename(staging, os.path.join(store, id))
        sync_directory(store)

def restore():
    metadata(selected)
    verify_directory(source)
    data = os.path.join(store, selected, 'data')
    verify_directory(data)
    with tempfile.TemporaryDirectory(prefix='.restore-', dir=store) as staging:
        replacement = os.path.join(staging, 'runtime')
        os.mkdir(replacement, 0o700)
        origin = open_directory(source)
        try:
            info = os.fstat(origin)
            if info.st_dev != os.lstat(replacement).st_dev:
                raise Refused('unavailable')
            preserved = [0, 0]
            for name in os.listdir(origin):
                if not selected_entry(name):
                    copy_entry(origin, name, os.path.join(replacement, name), preserved, True)
            saved = open_directory(data)
            try:
                restored = [0, 0]
                for name in os.listdir(saved):
                    if not selected_entry(name):
                        raise Refused('invalid')
                    copy_selected(saved, name, os.path.join(replacement, name), restored)
            finally:
                os.close(saved)
            os.chown(replacement, info.st_uid, info.st_gid)
            os.chmod(replacement, info.st_mode & 0o777)
            create(True)
            parent = open_directory(os.path.dirname(source))
            try:
                basename = os.path.basename(source)
                current = os.stat(basename, dir_fd=parent, follow_symlinks=False)
                if (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino):
                    raise Refused('invalid')
                rename_exchange = ctypes.CDLL(None, use_errno=True).renameat2
                if rename_exchange(parent, os.fsencode(basename), -100, os.fsencode(replacement), 2) != 0:
                    raise Refused('unavailable')
                os.fsync(parent)
                sync_directory(staging)
            finally:
                os.close(parent)
        finally:
            os.close(origin)

def deadline(_signal, _frame):
    raise Refused('unavailable')

try:
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(25)
    os.umask(0o077)
    os.makedirs(store, mode=0o700, exist_ok=True)
    verify_directory(store)
    info = os.lstat(store)
    if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise Refused('invalid')
    with open(os.path.join(store, '.lock'), 'a') as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        if action == 'create':
            create()
        elif action == 'restore':
            restore()
        elif action == 'delete':
            metadata(selected)
            removed = os.path.join(store, '.deleted-' + uuid.uuid4().hex)
            os.rename(os.path.join(store, selected), removed)
            sync_directory(store)
            shutil.rmtree(removed)
        elif action != 'list':
            raise Refused('invalid')
        print(json.dumps({'status': 'ok', 'snapshots': snapshots()}))
except Refused as error:
    print(json.dumps({'status': str(error)}))
except (OSError, ValueError, AttributeError):
    print(json.dumps({'status': 'unavailable'}))
`
