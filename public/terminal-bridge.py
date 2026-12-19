# Session-only bridge. Python 3 standard library; no installation or user config changes.
import argparse
import base64
import hmac
import http.server
import json
import os
import queue
import secrets
import signal
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

parser = argparse.ArgumentParser(description='Temporary Browsernetes terminal session')
parser.add_argument('origin')
parser.add_argument('--command', help='Run a command instead of opening an interactive sh session')
args = parser.parse_args()
ORIGIN = args.origin
if urlsplit(ORIGIN).scheme not in ('https', 'http') or urlsplit(ORIGIN).path:
    raise SystemExit('Pass the exact website origin, without a trailing slash.')
TOKEN = secrets.token_urlsafe(32)
events = queue.Queue(64)
connections = {}
lock = threading.Lock()
last_poll = 0
next_id = 0
stopping = threading.Event()
configured = threading.Event()
session_dir = tempfile.TemporaryDirectory(prefix='browser-kube-')
config_path = os.path.join(session_dir.name, 'kubeconfig')


def close_connection(cid):
    with lock:
        connection = connections.pop(cid, None)
    if connection:
        sock, done, _ = connection
        done.set()
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        sock.close()


def emit(event, done):
    while not done.is_set() and not stopping.is_set():
        try:
            events.put(event, timeout=1)
            return
        except queue.Full:
            pass


class TCP(socketserver.BaseRequestHandler):
    def handle(self):
        global next_id
        with lock:
            if time.monotonic() - last_poll > 35 or len(connections) >= 32:
                return
            next_id += 1
            cid = next_id
            done = threading.Event()
            connections[cid] = (self.request, done, threading.Lock())
        emit({'kind': 'open', 'id': cid}, done)
        try:
            while not done.is_set():
                chunk = self.request.recv(32768)
                if not chunk:
                    emit({'kind': 'end', 'id': cid}, done)
                    done.wait()
                    break
                emit({'kind': 'data', 'id': cid,
                      'bytes': base64.b64encode(chunk).decode()}, done)
        except OSError:
            pass
        finally:
            close_connection(cid)
            emit({'kind': 'close', 'id': cid}, threading.Event())


class HTTP(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, body=b'', content_type='application/json'):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        if self.headers.get('Origin') == ORIGIN:
            self.send_header('Access-Control-Allow-Origin', ORIGIN)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        expected_host = '127.0.0.1:%s' % self.server.server_port
        parts = self.path.split('/')
        return (self.headers.get('Host') == expected_host
                and self.headers.get('Origin') == ORIGIN
                and len(parts) == 3
                and hmac.compare_digest(parts[1], TOKEN))

    def do_OPTIONS(self):
        self.reply(204 if self.authorized() else 403)

    def do_GET(self):
        global last_poll
        if not self.authorized():
            self.reply(403)
            return
        path = self.path.split('/')[2]
        if path == 'hello':
            self.reply(200, json.dumps({'apiPort': tcp.server_address[1]}).encode())
        elif path == 'next':
            with lock:
                last_poll = time.monotonic()
            try:
                event = events.get(timeout=15)
            except queue.Empty:
                event = None
            self.reply(200, json.dumps(event).encode())
        else:
            self.reply(404)

    def do_POST(self):
        if not self.authorized():
            self.reply(403)
            return
        try:
            target = self.path.split('/')[2]
            length = int(self.headers.get('Content-Length', '0'))
            if length < 0 or length > 262144:
                self.reply(413)
                return
            body = self.rfile.read(length)
            if len(body) != length:
                raise ValueError('Incomplete body')
            if target == 'config':
                if not body:
                    self.reply(400)
                    return
                with lock:
                    if configured.is_set():
                        self.reply(409)
                        return
                    fd = os.open(config_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                    with os.fdopen(fd, 'wb') as output:
                        output.write(body)
                    configured.set()
                self.reply(204)
                return
            cid, action = target.split('-')
            cid = int(cid)
            with lock:
                connection = connections.get(cid)
            if action == 'close':
                close_connection(cid)
            elif connection:
                sock, _, writer_lock = connection
                with writer_lock:
                    if action == 'data':
                        sock.sendall(body)
                    elif action == 'end':
                        sock.shutdown(socket.SHUT_WR)
                    else:
                        self.reply(400)
                        return
            self.reply(204)
        except (ValueError, OSError):
            self.reply(400)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


tcp = Server(('127.0.0.1', 0), TCP)
http = http.server.ThreadingHTTPServer(('127.0.0.1', 0), HTTP)
http.daemon_threads = True
for server in (tcp, http):
    threading.Thread(target=server.serve_forever, daemon=True).start()
print('Paste this connection address into Browsernetes → Inspect → Connect your terminal:', flush=True)
print('http://127.0.0.1:%s/#%s' % (http.server_port, TOKEN), flush=True)
print('Then click Open temporary shell on the website. No existing kubeconfig is changed.', flush=True)
print('API port: %s. Ctrl+C cancels while waiting.' % tcp.server_address[1], flush=True)


def watch_browser():
    while not stopping.wait(2):
        with lock:
            expired = time.monotonic() - last_poll > 35
            ids = list(connections) if expired else []
        for cid in ids:
            close_connection(cid)


def interrupted(signum, frame):
    raise SystemExit(128 + signum)


for name in ('SIGTERM', 'SIGHUP'):
    if hasattr(signal, name):
        signal.signal(getattr(signal, name), interrupted)
threading.Thread(target=watch_browser, daemon=True).start()
child = None
result = 0
try:
    configured.wait()
    env = os.environ.copy()
    env.update(KUBECONFIG=config_path, HISTFILE='/dev/null', ENV='', BASH_ENV='')
    print('Temporary shell: use kubectl or helm as usual. Type exit to disconnect and clean up.', flush=True)
    if args.command:
        child = subprocess.Popen(['/bin/sh', '-c', args.command], env=env)
    else:
        with open('/dev/tty', 'r+b', buffering=0) as tty:
            child = subprocess.Popen(['/bin/sh', '-i'], env=env,
                                     stdin=tty, stdout=tty, stderr=tty)
    # Ctrl+C belongs to the session shell and its commands, not the bridge.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    result = child.wait()
except KeyboardInterrupt:
    result = 130
except OSError as error:
    print('Could not start the session shell. Run from a local POSIX terminal, or use --command.', file=sys.stderr)
    result = 1
finally:
    stopping.set()
    if child is not None and child.poll() is None:
        child.kill()
        child.wait()
    with lock:
        ids = list(connections)
    for cid in ids:
        close_connection(cid)
    for server in (tcp, http):
        server.shutdown()
        server.server_close()
    session_dir.cleanup()
    print('Disconnected. Temporary kubeconfig removed.', flush=True)
raise SystemExit(result)
