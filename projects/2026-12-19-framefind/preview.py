"""Capture the real, bundled FrameFind UI in a fresh headless Chrome profile."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
from threading import Event, Thread


# Wait for trained workers and two painted frames before releasing page load.
# The wrapper occupies exactly one viewport and has no visible content of its own.
PAGE = """<!doctype html><meta charset="utf-8">
<style>*{margin:0;border:0}iframe{display:block;width:100vw;height:100vh}</style>
<iframe title="FrameFind" src="FrameFind-Scale.html"></iframe>
<script>
const frame = document.querySelector('iframe')
frame.onload = async () => {
  const doc = frame.contentDocument
  await doc.fonts.ready
  const sleep = () => new Promise(resolve => setTimeout(resolve, 60))
  for (let i = 0; i < 300 && doc.querySelector('#stage').hidden; i++) await sleep()
  if (doc.querySelector('#stage').hidden || doc.querySelectorAll('#matches button').length !== 5 ||
      doc.querySelector('#parity').textContent !== '5 / 5 exact' ||
      doc.documentElement.scrollWidth > doc.documentElement.clientWidth) {
    await fetch('/failed')
    return
  }
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await fetch('/ready')
}
</script>
<img hidden alt="" src="/wait">"""


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path not in ('/wait', '/ready', '/failed'):
            return super().do_GET()
        if self.path == '/wait':
            self.server.done.wait(28)
        else:
            self.server.ready = self.path == '/ready'
            self.server.done.set()
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


def capture(width, height):
    with TemporaryDirectory() as tmp:
        site = Path(tmp) / 'site'
        site.mkdir()
        shutil.copy('FrameFind-Scale.html', site)
        (site / 'index.html').write_text(PAGE, encoding='utf-8')
        output = Path(tmp) / 'frame.png'
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=site)) as server:
            server.done = Event()
            server.ready = False
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                subprocess.run([
                    'google-chrome', '--headless', '--disable-background-networking',
                    '--hide-scrollbars', '--force-device-scale-factor=1',
                    f'--window-size={width},{height}', f'--user-data-dir={tmp}/profile',
                    f'--screenshot={output}', f'http://127.0.0.1:{server.server_port}/',
                ], check=True, timeout=40, capture_output=True)
                if not server.ready:
                    raise RuntimeError('Preview did not finish loading')
                data = output.read_bytes()
                if data[:8] != bytes.fromhex('89504e470d0a1a0a') or struct.unpack('>II', data[16:24]) != (width, height):
                    raise RuntimeError('Unexpected capture dimensions')
                return data
            finally:
                server.done.set()
                server.shutdown()


if __name__ == '__main__':
    for name, width, height in [('review', 1280, 900), ('phone', 390, 932)]:
        png = capture(width, height)
        Path(name + '.png').write_bytes(png)
        print(f'{name}.png {width}x{height} {len(png)} bytes')
