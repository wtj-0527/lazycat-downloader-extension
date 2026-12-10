"""Mock LazyCat downloader (HTTPS :18443) + test pages (:18080) for tests/e2e.test.js.
It mimics the real server: requires the HC-Auth-Token cookie and rejects cross-site writes."""
import http.server, ssl, json, sys, threading, time, os
HERE=os.path.dirname(os.path.abspath(__file__))
TMP=os.environ.get('E2E_TMP','/tmp/lazycat-dl-e2e')
os.makedirs(TMP,exist_ok=True)
LOG=os.path.join(TMP,'mock.jsonl')
tasks=[]
def log(rec): open(LOG,'a').write(json.dumps(rec,ensure_ascii=False)+'\n')
class API(http.server.BaseHTTPRequestHandler):
    def send_json(self,code,obj):
        b=json.dumps(obj,ensure_ascii=False).encode()
        self.send_response(code); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b)
    def handle_any(self):
        n=int(self.headers.get('Content-Length') or 0); body=self.rfile.read(n).decode() if n else ''
        origin=self.headers.get('Origin'); sfs=self.headers.get('Sec-Fetch-Site'); cookie=self.headers.get('Cookie') or ''
        log({'m':self.command,'p':self.path,'origin':origin,'sfs':sfs,'auth':'HC-Auth-Token=' in cookie,'body':body})
        if 'HC-Auth-Token=' not in cookie:
            self.send_response(307); self.send_header('Location','https://demo.heiyu.space/sys/login'); self.end_headers(); return
        if self.command!='GET':
            if sfs=='cross-site' or (origin and origin!='https://downloader.demo.heiyu.space'):
                return self.send_json(403,{'error':{'code':'cross_origin','message':'拒绝跨站写入请求'}})
        p=self.path.split('?')[0]
        if p=='/api/health': return self.send_json(200,{'status':'ok'})
        if p=='/api/tasks' and self.command=='GET': return self.send_json(200,{'tasks':tasks})
        if p=='/api/tasks' and self.command=='POST':
            d=json.loads(body or '{}')
            if not d.get('url'): return self.send_json(400,{'error':{'code':'invalid_request','message':'empty'}})
            if '#' in d['url']: return self.send_json(400,{'error':{'code':'invalid_request','message':'fragment'}})
            t={'id':'t%d'%(len(tasks)+1),'name':d.get('filename') or d['url'].split('/')[-1],'source':d['url'],'status':'downloading','total_bytes':1000,'downloaded_bytes':420,'download_speed':2048,'type':d.get('type','')}
            tasks.insert(0,t); return self.send_json(201,t)
        if p.startswith('/api/extension/') and p.endswith('/tasks') and self.command=='POST':
            d=json.loads(body or '{}')
            if not d.get('url'): return self.send_json(400,{'error':{'code':'invalid_request','message':'empty'}})
            if 'device-unknown' in d['url']: return self.send_json(400,{'error':{'code':'device_required','message':'device'}})
            t={'id':'t%d'%(len(tasks)+1),'name':d['url'].split('/')[-1],'source':d['url'],'status':'downloading','total_bytes':1000,'downloaded_bytes':0,'download_speed':0,'download_to_device':bool(d.get('download_to_device'))}
            tasks.insert(0,t); return self.send_json(201,t)
        if p.startswith('/api/tasks/') and self.command=='POST':
            _,_,_,tid,act=p.split('/')
            for t in tasks:
                if t['id']==tid: t['status']={'pause':'paused','resume':'downloading','retry':'downloading'}[act]; return self.send_json(200,t)
            return self.send_json(404,{'error':{'code':'not_found'}})
        if p.startswith('/api/tasks/') and self.command=='DELETE':
            tid=p.split('/')[3]; tasks[:]=[t for t in tasks if t['id']!=tid]; self.send_response(204); self.end_headers(); return
        return self.send_json(404,{'error':{'code':'not_found'}})
    do_GET=do_POST=do_DELETE=handle_any
    def log_message(self,*a): pass
class Files(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        p=self.path.split('?')[0]
        if p=='/':
            html=b'''<html><body><h1>test</h1><a id="zip" href="/files/app.zip">app.zip</a> <a id="pdf" href="/files/doc.pdf">doc.pdf</a> <a id="txt" href="/files/readme.txt">readme</a>
<p>magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=hello</p>
<video id="v" src="/media/movie.mp4" width="640" height="360" muted autoplay></video></body></html>'''
            self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers(); self.wfile.write(html); return
        data=BIG
        self.send_response(200)
        if p.startswith('/media/'): self.send_header('Content-Type','video/mp4')
        else:
            self.send_header('Content-Type','application/octet-stream'); self.send_header('Content-Disposition','attachment; filename="%s"'%p.split('/')[-1])
        self.send_header('Content-Length',str(len(data))); self.end_headers()
        try: self.wfile.write(data)
        except Exception: pass
    def log_message(self,*a): pass
BIG=os.urandom(1200000)
s=http.server.ThreadingHTTPServer(('127.0.0.1',18443),API)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(os.path.join(TMP,'cert.pem'),os.path.join(TMP,'key.pem')); s.socket=ctx.wrap_socket(s.socket,server_side=True)
threading.Thread(target=s.serve_forever,daemon=True).start()
http.server.ThreadingHTTPServer(('127.0.0.1',18080),Files).serve_forever()
