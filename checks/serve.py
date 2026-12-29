"""serve.py - the local web server the browser checks open the page from: python checks/serve.py <port> (serves the folder it is
started in, on 127.0.0.1 only).
Who calls it: the checks in this folder (page_check, panes_check, update_check, ...), each in its own process.
Why not python -m http.server: that one keeps only 5 waiting connections. A test browser asks for some 20 files at once, and
while the PC is busy (checks run at low priority on 2 cores, checks/run_suites.py) the 6th one was refused
(ERR_CONNECTION_REFUSED), so a page sometimes never started. This one keeps 128 and logs nothing."""
import functools, http.server, os, sys


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1])
    Server(('127.0.0.1', port), functools.partial(Quiet, directory=os.getcwd())).serve_forever()
