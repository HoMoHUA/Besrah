from playwright.sync_api import sync_playwright
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
import tempfile,threading,os
os.chdir("apps/miniapp")
class Quiet(SimpleHTTPRequestHandler):
 def do_GET(self):
  if self.path != '/': return super().do_GET()
  self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(b'<body></body>')
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Quiet)
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as pw,tempfile.TemporaryDirectory() as tmp:
 def start():
  ctx=pw.chromium.launch_persistent_context(tmp,headless=True,args=['--no-sandbox'],viewport={'width':390,'height':800})
  p=ctx.new_page();p.set_default_timeout(3000)
  p.on("pageerror",lambda e: print('error',e))
  p.goto(url)
  p.evaluate("""async()=>{const {openVault}=await import('/session-vault.js'),{createStore}=await import('/store.js');window.boot=async()=>{window.vault=await openVault(localStorage,undefined,()=>{throw Error('vault')});window.store=createStore(localStorage,{vault})};await boot()}""")
  return ctx,p
 ctx,p=start()
 p.evaluate("""async()=>{store.setSnappSession({access:'x'.repeat(35),refresh:'z'.repeat(21),deviceId:'11111111-2222-4333-8444-555555555555'},'1234');store.setTapsiSession({accessToken:'t'.repeat(33),refreshToken:'r'.repeat(41)},'5678');store.setSnappPaySession({access:'p'.repeat(31),refresh:'q'.repeat(22),expAt:null},'8765');await store.flushSessions()}""")
 assert not p.evaluate("JSON.stringify(localStorage).includes('xxxxxxxx')")
 ctx.close();ctx,p=start()
 assert p.evaluate("[store.snappLink().phoneHint,store.tapsiLink().phoneHint,store.snappPayLink().phoneHint]")==['1234','5678','8765']
 p.evaluate("""async()=>{store.setSnappSession({...store.snappSession(),access:'y'.repeat(32)});store.setTapsiSession(null);await store.flushSessions();await boot()}""")
 assert p.evaluate("store.snappSession().access[0]==='y' && !store.tapsiLink() && !!store.snappPayLink()")
 p.evaluate("async()=>{store.clearLocalProfile();await store.flushSessions();await boot()}")
 assert p.evaluate("!store.snappSession()&&!store.snappPaySession()&&!store.tapsiSession()")
 print('PASS: restart, rotate, unlink, clear')
 p.goto(url)
 p.evaluate("""async()=>{const {createFoodView}=await import('/views/food.js');const base={name:'شمال',id:'s:aaa',provider:'snappfood',matched:[],rating:4,category:'غذا',openSnapshot:{},capturedAt:new Date().toISOString()};const item=name=>({name,priceState:'known',priceToman:1,finalPriceToman:1});const api={foodSearch:async()=>({vendors:[base],total:1}),foodVendor:async()=>({...base,menu:[{category:'غذاها',items:[item('پیتزا قارچ'),item('پیتزا مرغ')]},{category:'سرد',items:[item('نوشابه')]}],itemCount:3})};const actions={markView:(_,t)=>history.replaceState(t,''),pushView:(_,t)=>history.pushState(t,''),viewToken:()=>history.state,back:()=>history.back()};window.v=createFoodView({api,actions});onpopstate=e=>v.applyViewToken(e.state);document.body.replaceChildren(v.el);v.onShow()}""")
 p.get_by_text('منو و جزئیات',exact=True).click()
 p.get_by_text('سرد',exact=True).first.click()
 assert 'پیتزا قارچ' not in p.locator('body').inner_text()
 p.go_back();p.get_by_text('پیتزا قارچ',exact=True).wait_for()
 p.go_forward();p.wait_for_function("!document.body.innerText.includes('پیتزا قارچ')")
 p.go_back();p.get_by_text('پیتزا قارچ',exact=True).wait_for()
 p.locator('.fd-detail input').press_sequentially('قارچ')
 assert 'نوشابه' not in p.locator('body').inner_text()
 p.go_back();p.get_by_text('نوشابه',exact=True).wait_for()
 p.go_back();p.get_by_text('منو و جزئیات',exact=True).wait_for()
 print('PASS: menu, category, search, back/forward')
 ctx.close()
