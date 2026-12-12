from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import os
os.chdir('mobile/Web'); slots={}
class Handler(SimpleHTTPRequestHandler):
 def do_GET(self):
  if self.path!='/api/signal':return super().do_GET()
  data=slots.get(self.headers.get('Authorization'))
  self.send_response(200 if data else 204);self.end_headers()
  if data:self.wfile.write(data)
 def do_POST(self):
  if self.path!='/api/signal':return self.send_error(404)
  slots[self.headers.get('Authorization')]=self.rfile.read(int(self.headers['Content-Length']))
  self.send_response(204);self.end_headers()
ThreadingHTTPServer(('127.0.0.1',8932),Handler).serve_forever()
