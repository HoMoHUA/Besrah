from playwright.sync_api import sync_playwright
from navigation_smoke import check_navigation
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
  ctx=pw.chromium.launch_persistent_context(tmp,has_touch=True,headless=True,args=['--no-sandbox'],viewport={'width':390,'height':800})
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
 # Serve only local files at two synthetic HTTPS origins. Exercise the actual
 # guest profile link, HttpOnly cookie isolation and the old IndexedDB encryption context.
 from pathlib import Path
 from urllib.parse import urlsplit
 old, new = 'https://besrah.arklyn.ir/', 'https://jorin.arklyn.ir/'
 with pw.chromium.launch(headless=True,args=['--no-sandbox']) as browser:
  isolated=browser.new_context(service_workers='block',viewport={'width':320,'height':750})
  page=isolated.new_page()
  page.set_default_timeout(5000)
  def local_only(route):
   target=urlsplit(route.request.url)
   if target.netloc not in ('besrah.arklyn.ir','jorin.arklyn.ir'): return route.abort()
   if target.path=='/api/account/session': return route.fulfill(json={'authenticated':False,'available':True})
   path=Path(target.path.lstrip('/') or 'index.html')
   if '..' in path.parts or not path.is_file(): return route.fulfill(status=404,body='')
   return route.fulfill(path=path)
  isolated.route('**/*',local_only)
  isolated.add_cookies([dict(url=old,name='bsr_session',value='fixture',httpOnly=True,secure=True)])
  page.goto(old+'offline.html')
  page.evaluate("""async()=>{
    const {openVault}=await import('/session-vault.js'), {createStore}=await import('/store.js')
    const vault=await openVault(localStorage)
    const s=createStore(localStorage,{vault})
    s.setSnappSession({access:'x'.repeat(35),refresh:'z'.repeat(21),deviceId:'11111111-2222-4333-8444-555555555555'},'1234')
    s.setTapsiSession({accessToken:'t'.repeat(33),refreshToken:'r'.repeat(41)},'5678')
    s.setSnappPaySession({access:'p'.repeat(31),refresh:'q'.repeat(22),expAt:null},'8765')
    await s.flushSessions()
    localStorage.setItem('besrah:services:v1','["besrah","food","pay"]')
  }""")
  page.goto(new+'?example=1#test')
  assert not isolated.cookies(new)
  page.locator('.sv-tile__name').first.wait_for()
  assert page.locator('.sv-tile__name').all_text_contents()==['جورین‌راه','جورین‌فود','جورین‌کالا']
  # Real HM7 runtime and Jorin app styles, including narrow devices and both motion preferences.
  page.evaluate('document.fonts.ready')
  assert page.evaluate("""()=> {
    const names = ['rah','food','kala']
    const quick = document.querySelector('.hm-quick__ico .hms')
    return !!window.HM7 && document.fonts.check('18px HMSymbol') &&
      document.fonts.check('15px Estedad', 'جورین') && getComputedStyle(document.body).fontFamily.startsWith('Estedad') &&
      document.documentElement.scrollWidth <= 320 &&
      [...document.querySelectorAll('.hm-quick__label')].every(n => n.scrollWidth <= n.clientWidth) &&
      [...document.querySelectorAll('.sv-tile__art')].every((n,i)=>{
        const s=getComputedStyle(n), mark=n.querySelector('svg.service-logo')
        return s.boxShadow==='none' && s.borderWidth==='0px' && s.backgroundColor==='rgba(0, 0, 0, 0)' &&
          mark?.dataset.mark===names[i] && mark.getAttribute('aria-hidden')==='true' &&
          mark.getBBox().width>60 && mark.getBBox().height>70 && !n.querySelector('.hms, img, rect') &&
          getComputedStyle(mark.firstElementChild).fill!==getComputedStyle(mark.lastElementChild).fill
      }) && quick && getComputedStyle(quick).fontFamily.includes('HMSymbol') && getComputedStyle(quick,'::before').content!=='none'
  }""")
  page.locator('#q').focus()
  assert page.locator('.search-option svg.service-logo--compact').evaluate_all("""marks => {
    const food = document.querySelectorAll('svg[data-mark="food"] .service-logo__dot')
    const hasBite = dot => {
      const point = dot.ownerSVGElement.createSVGPoint()
      point.x=26
      point.y=34
      if (!dot.isPointInFill(point)) return false
      point.x=35
      point.y=28
      return !dot.isPointInFill(point)
    }
    return food.length>=2 && [...food].every(hasBite) &&
      marks.map(m => m.dataset.mark).join(',')==='rah,food,kala' &&
      marks[0].querySelector('path').getAttribute('d').split('M').length===2
  }""")
  page.locator('#q').press('Escape')
  page.emulate_media(reduced_motion='no-preference')
  assert page.evaluate("""async()=>{
    const {loading}=await import('/ui/loading.js')
    const a=loading('در حال بررسی'), b=loading('در حال محاسبه',true)
    document.body.append(a,b)
    const motion=(n,s)=>getComputedStyle(n.querySelector(s)).animationName
    const ok=motion(a,'.jr-dot')==='jr-bob' && !a.querySelector('.jr-approach') &&
      motion(b,'.jr-cursor')==='jr-travel' && motion(b,'.jr-ripple')==='jr-pulse' &&
      motion(b,'.jr-line')==='jr-trace' && motion(b,'.jr-dot')==='jr-arrive' &&
      b.querySelector('.jr-approach').getAttribute('d').endsWith('30 36')
    // Sample the actual CSS keyframes. The marker must stay on the growing stroke,
    // including the temporary bridge from the end of the J to the orange dot.
    const animations=b.getAnimations({subtree:true})
    const sample=ms=>animations.forEach(a=>{ a.pause(); a.currentTime=ms })
    const offset=node=>parseFloat(getComputedStyle(node).strokeDashoffset)
    const cursor=b.querySelector('.jr-cursor path'), line=b.querySelector('.jr-line'), gap=b.querySelector('.jr-approach')
    const point=(p,ratio)=>p.getPointAtLength(p.getTotalLength()*ratio)
    const dist=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
    for(const ms of [360,840,1230,1450,1600]){
      sample(ms)
      const stroke=ms<1296 ? line : gap
      const head=point(cursor,-offset(cursor)/cursor.pathLength.baseVal)
      if(dist(head,point(stroke,1-offset(stroke)/100))>.12) return false
      if(ms===840 && Math.abs(offset(line)-50)>2) return false
    }
    sample(1728)
    const dot=b.querySelector('.jr-dot')
    if(dist(point(cursor,1),{x:dot.cx.baseVal.value,y:dot.cy.baseVal.value})>.01 ||
       parseFloat(getComputedStyle(b.querySelector('.jr-ripple')).opacity)<.5) return false
    sample(4800)
    if(offset(line)!==0 || getComputedStyle(gap).opacity!=='0' ||
       getComputedStyle(b.querySelector('.jr-cursor')).opacity!=='0' || getComputedStyle(dot).transform!=='none') return false
    document.documentElement.dataset.motion='reduce'
    const still=!a.getAnimations({subtree:true}).length && !b.getAnimations({subtree:true}).length
    document.documentElement.dataset.motion='auto'
    return ok && still
  }""")
  page.emulate_media(reduced_motion='reduce')
  assert page.evaluate("""()=>[...document.querySelectorAll('.jr-wait')].every(n=>{
    const still=!n.getAnimations({subtree:true}).length
    n.remove()
    return still
  })""")
  print('PASS: Jorin marks, HM7 controls, compact search, narrow RTL layout, both loaders and reduced motion')
  page.locator('#nav > button[data-view="profile"]').click()
  assert page.evaluate("""()=>[...document.querySelectorAll('#nav [data-view]')].every(tab=>{
    const selected=tab.dataset.view==='profile'
    const shown=[...tab.querySelectorAll('.hms')].filter(i=>getComputedStyle(i).display!=='none')
    return shown.length===1 && shown[0].classList.contains(selected?'nav-filled':'nav-outline') &&
      getComputedStyle(shown[0],'::before').content!=='none'
  })""")
  page.get_by_role('link',name='ادامه با ورود قبلی').click()
  page.wait_for_url(old)
  assert page.evaluate('document.referrer')==''
  assert any(c['name']=='bsr_session' and c['value']=='fixture' for c in isolated.cookies(old))
  assert page.evaluate("""async()=>{
    const {openVault}=await import('/session-vault.js'), {createStore}=await import('/store.js')
    const {createServiceStore}=await import('/service-store.js')
    const s=createStore(localStorage,{vault:await openVault(localStorage)})
    return [s.snappLink().phoneHint,s.tapsiLink().phoneHint,s.snappPayLink().phoneHint,createServiceStore(localStorage).all()]
  }""")==['1234','5678','8765',['besrah','food','pay']]
  print('PASS: Jorin and previous host isolated, saved IDs and all three provider sessions preserved')
  page.emulate_media(reduced_motion='no-preference')
  # Real trip sheet and station selection. Hold the route request, then release an error.
  page.evaluate("""async()=>{
    const {createTripView}=await import('/views/trip.js')
    const stations=[{name:'اول',lines:[1],lat:36.3,lon:59.6},{name:'دوم',lines:[1],lat:36.31,lon:59.63}]
    const api={trip:()=>new Promise((_,reject)=>{window.finishTrip=()=>reject(Error('fixture'))})}
    const view=window.testTrip=createTripView({api,actions:{go(){}},state:{get:()=>({stations})}})
    document.body.dataset.view='trip'
    document.querySelector('#panel').replaceChildren(view.el)
    view.onShow({fromText:'اول'})
    const fields=view.el.querySelectorAll('.tp-station')
    for(const [i,st] of stations.entries()){
      fields[i].value='1:'+st.name
      fields[i].dispatchEvent(new Event('change'))
    }
  }""")
  page.locator('.tp-bsheet__head .jr-loader--route').wait_for()
  page.wait_for_function("""()=> {
    const rect=document.querySelector('.jr-loader--route').getBoundingClientRect()
    return rect.top>0 && rect.bottom<document.querySelector('#nav').getBoundingClientRect().top
  }""")
  assert page.locator('.tp-wait__points bdi').all_text_contents()==['ایستگاه اول','ایستگاه دوم']
  assert page.locator('.tp-wait .hms-arrow_left').count()==1
  # Return to the address step before the server replies. A late error cannot restore the old wait.
  page.evaluate("() => { testTrip.applyViewToken('to'); finishTrip() }")
  assert page.locator('.tp-wait .jr-loader').count()==0
  assert page.locator('.tp-out [role="alert"]').count()==0
  page.evaluate("testTrip.applyViewToken('done')")
  page.locator('.tp-wait .jr-loader').wait_for()
  page.evaluate('finishTrip()')
  page.locator('.tp-out [role="alert"]').wait_for()
  assert page.locator('.tp-wait .jr-loader').count()==0
  page.locator('.tp-out [role="alert"] button').evaluate('button=>button.click()')
  page.locator('.tp-wait .jr-loader').wait_for()
  page.evaluate("testTrip.onHide()")
  assert page.locator('.tp-wait .jr-loader').count()==0
  assert not page.locator('.tp-submit').is_disabled()
  print('PASS: route animation above folded sheet, back, late response, retry and hide')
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
 p.goto(url)
 p.route("**/api/bus/stops/tile/**",lambda r:r.fulfill(json={"s":[[123,"اتوبوس نمونه",36.3,59.58]]}))
 for css in ['vendor/hm7/tokens.css','vendor/hm7/components/bundle.css','skin.css','loading.css','app.css']:
  p.add_style_tag(url=url+css)
 p.add_style_tag(content='canvas {width:360px!important;height:400px!important;display:block} .tp-map__viewport {height:400px!important}')
 p.evaluate("""async()=>{
  const {createMapPicker}=await import('/ui/map-picker.js');
  const {createSheetHost}=await import('/ui/sheet.js');
  const {createStationSheet}=await import('/ui/station.js');
  const {createBusStopPanel}=await import('/ui/bus-stop.js');
  const appEl=document.createElement('main'),root=document.createElement('div');
  document.body.replaceChildren(appEl,root);
  const sheet=createSheetHost({root,appEl});
  const start={lat:36.3,lon:59.58};
  const station={...start,name:'مترو نمونه',lines:[1]};
  const api={next:async()=>{throw Error('offline')},busEta:async()=>{if(window.busFailed) throw Error('offline');return {arrivals:[{line:'1',destination:'نمونه',state:'live',etaMin:4}]}}};
  const metro=createStationSheet({sheet,api,store:(await import("/store.js")).createStore(localStorage),getStations:()=>[station],getOrders:()=>({})});
  window.mode='metro';
  window.picker=createMapPicker({inline:true,start,zoom:17,choices:[],transit:{
    stations:()=>mode==='metro'?[station]:[],busStops:true,onStation:s=>metro.show(s.name),
    onBusStop:stop=>{
      const panel=createBusStopPanel({api,stop,onPlan:(_,key)=>{window.plan=key;sheet.close()}});
      sheet.open(panel.el,{labelledBy:panel.labelledBy,onClosed:panel.close});
    }
  }});
  appEl.append(picker.el);picker.start()
 }""")
 for mode in ['metro','bus']:
  p.evaluate("m=>{window.mode=m;picker.redraw()}",mode)
  p.wait_for_timeout(550)
  box=p.locator('canvas').first.bounding_box()
  def tap():
   p.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2)
   p.locator('[role=dialog]').wait_for()
  tap()
  p.locator('.sheet-scrim').dispatch_event('click',{'detail':1})
  p.wait_for_timeout(800)
  assert p.locator('[role=dialog]').is_visible()
  if mode=='bus':
   p.get_by_text('۴ دقیقه',exact=True).wait_for()
   p.evaluate('window.busFailed=true')
  p.get_by_text('تازه سازی' if mode=='metro' else 'به‌روزرسانی',exact=True).first.click()
  if mode=='bus':
   p.get_by_text('زمان زنده در دسترس نیست').wait_for()
   assert not p.get_by_text('۴ دقیقه',exact=True).count()
   p.evaluate('window.busFailed=false')
   p.get_by_text('به‌روزرسانی',exact=True).first.click()
   p.get_by_text('۴ دقیقه',exact=True).wait_for()
  p.go_back()
  p.locator('[role=dialog]').wait_for(state='detached')
  tap()
  p.touchscreen.tap(10,10)
  p.locator('[role=dialog]').wait_for(state='detached')
  if mode=='bus':
   for label,key in [('مسیر تا این ایستگاه','to'),('از این ایستگاه','from')]:
    tap()
    p.get_by_text(label,exact=True).click()
    p.locator('[role=dialog]').wait_for(state='detached')
    assert p.evaluate('window.plan')==key
  print('PASS: touch, delayed click, refresh, Back, backdrop',mode)
 # Real application shell and all primary tabs. No external calls.
 errors=[]
 p.on('pageerror',lambda error: errors.append(str(error)))
 p.route('**/api/**',lambda r:r.fulfill(status=503,json={'error':'offline'}))
 p.route('**/api/account/session',lambda r:r.fulfill(json={'authenticated':True,'available':True,'smsAvailable':True,'methods':['phone'],'person':{'phone':'09120000000','phoneVerified':False},'trial':{'status':'unverified'}}))
 p.route('**/api/account/phone/otp/send',lambda r:r.fulfill(json={'accepted':True}))
 p.route('**/api/account/phone/otp/verify',lambda r:r.fulfill(json={'authenticated':True,'available':True,'person':{'phone':'09120000000','phoneVerified':True},'trial':{'status':'eligible'}}))
 p.route('**/api/account/trial',lambda r:r.fulfill(json={'trial':{'status':'trialing','endsAt':1800000000}}))
 p.goto(url+'index.html')
 p.locator('#boot').wait_for(state='detached')
 for tab in ['saved','services','settings','home','profile']:
  p.locator('#nav > button[data-view="'+tab+'"]').tap()
  p.locator('#nav > button[data-view="'+tab+'"][aria-current="page"]').first.wait_for()
  print('PASS: tab',tab)
 p.get_by_text('ارسال کد تأیید جورین',exact=True).tap()
 p.get_by_label('کد تأیید جورین',exact=True).fill('۱۲۳۴۵۶')
 p.get_by_text('تأیید کد جورین',exact=True).tap()
 p.get_by_text('شروع دورهٔ آزمایشی ۷ روزه',exact=True).tap()
 p.get_by_text('به وقت تهران',exact=False).first.wait_for()
 p.get_by_text('مشاهدهٔ اعتبار اسنپ‌پی',exact=True).tap()
 p.locator('#panel [data-view="shop"]').wait_for()
 assert not errors,errors
 print('PASS: verification, trial and credit navigation')
 # Verify the actual browser → Fastify → SQLite path without mocked account responses.
 import subprocess, atexit
 core=subprocess.Popen(['node','tests/browser/account-server.mjs'],cwd='../..',stdout=subprocess.PIPE,text=True)
 atexit.register(core.terminate)
 address=next(line.strip()[6:] for line in core.stdout if line.startswith('READY '))
 ctx.close()
 guest_browser=pw.chromium.launch(headless=True)
 try:
  check_navigation(guest_browser,address+'/app/')
 finally:
  guest_browser.close()
 ctx=pw.chromium.launch_persistent_context(tmp,has_touch=True,headless=True,viewport={'width':390,'height':800})
 login=ctx.request.post(address+'/app/api/account/phone/login',data={'phone':'09120000000','password':'Test-only-4937'})
 assert login.ok,login.status
 p=ctx.new_page()
 p.set_default_timeout(5000)
 p.on('pageerror',lambda error: errors.append(str(error)))
 p.goto(address+'/app/')
 p.locator('#boot').wait_for(state='detached')
 p.locator('#nav > button[data-view="profile"]').tap()
 def choose(label):
  p.get_by_text(label,exact=True).tap()
 other=pw.request.new_context()
 assert other.post(address+'/app/api/account/phone/login',data={'phone':'09120000000','password':'Test-only-4937'}).ok
 choose('نشست‌های فعال جورین')
 p.once('dialog',lambda dialog:dialog.accept())
 choose('بستن این نشست')
 p.get_by_text('نشست انتخاب‌شده بسته شد.',exact=True).wait_for()
 assert other.get(address+'/app/api/account/session').json()['authenticated'] is False
 assert ctx.request.get(address+'/app/api/account/session').json()['authenticated'] is True
 other.dispose()
 print('PASS: revoke one device while preserving current browser')
 choose('ویرایش نام')
 p.get_by_label('نام',exact=True).fill('آرش')
 choose('ذخیرهٔ نام')
 p.get_by_text('نام شما ذخیره شد.',exact=True).wait_for()
 choose('شارژ آزمایشی')
 choose('۱۰۰ تومان')
 choose('تأیید پرداخت آزمایشی')
 p.get_by_text('موجودی آزمایشی · ۱۰۰ تومان',exact=True).wait_for()
 choose('یک‌ماهه · ۱۰۰ تومان')
 choose('پرداخت از کیف پول')
 choose('تأیید پرداخت آزمایشی')
 p.get_by_text('موجودی آزمایشی · ۰ تومان',exact=True).wait_for()
 p.reload()
 p.locator('#boot').wait_for(state='detached')
 p.locator('#nav > button[data-view="profile"]').tap()
 choose('سابقه و رسیدها')
 choose('یک‌ماهه · موفق · ۱۰۰ تومان')
 p.once('dialog',lambda dialog:dialog.accept())
 choose('برگشت دورهٔ شروع‌نشده')
 p.get_by_text('موجودی آزمایشی · ۱۰۰ تومان',exact=True).wait_for()
 state=ctx.request.get(address+'/app/api/account/session').json()
 assert state['person']['firstName']=='آرش'
 assert state['billing']['rows'][0]['refundId'] and state['billing']['ends'] is None
 assert state['trial']['status']=='trialing'
 ctx.clear_cookies()
 p.reload()
 p.locator('#boot').wait_for(state='detached')
 p.locator('#nav > button[data-view="profile"]').tap()
 p.locator('#pl-phone').fill('09120000000')
 p.locator('#pl-phone').press('Enter')
 choose('رمزم را فراموش کردم')
 p.locator('#pl-code').wait_for()
 code=next(line.split()[1] for line in core.stdout if line.startswith('TEST_CODE '))
 p.locator('#pl-code').fill(code)
 p.locator('#pl-reset').fill('Test-only-4938')
 p.locator('#pl-confirm').fill('Test-only-4938')
 choose('ثبت رمز جدید')
 p.locator('#pl-password').fill('Test-only-4938')
 p.locator('#pl-password').press('Enter')
 p.get_by_text('ویرایش نام',exact=True).wait_for()
 print('PASS: offline SMS recovery and fresh sign-in')
 p.locator('#nav > button[data-view="home"]').tap()
 p.locator('.bi-panel > summary:visible').tap()
 question=p.get_by_label('پیام به دستیار جورین',exact=True)
 question.fill('دو تا پیتزا و یه نوشابه')
 p.locator('.bi-form button:visible').tap()
 assert '۲۵۰٬۰۰۰' in p.locator('.bi-sum:visible').inner_text()
 assert p.locator('.bi-panel:visible').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
 choose('دیدن این منو')
 choose('از این منو بپرس')
 p.locator('.bi-form input:visible').fill('پیتزا')
 p.locator('.bi-form button:visible').tap()
 assert '۱۱۰٬۰۰۰' in p.locator('.bi-sum:visible').inner_text()
 p.go_back()
 p.locator('.view--home:visible .bi-panel > summary').wait_for()
 assert p.locator('.bi-sum:visible').count()==0
 print('PASS: conversational basket, selected menu, history and cleanup')
 p.set_viewport_size({'width':320,'height':720})
 p.evaluate("localStorage.setItem('besrah:prefs',JSON.stringify({foodBudgetToman:105000,shopBudgetToman:600000,transitPriority:'walk'}))")
 p.reload()
 p.locator('#boot').wait_for(state='detached')
 p.locator('#nav > button[data-view="home"]').tap()
 p.locator('.bi-panel > summary:visible').tap()
 choose('حافظهٔ من')
 p.locator('.bi-privacy label').filter(has_text='سقف غذا').locator('input').check()
 choose('با ذخیرهٔ موارد انتخابی در حساب موافقم')
 p.get_by_text('لغو رضایت و پاک کردن حافظه',exact=True).wait_for()
 state=ctx.request.get(address+'/app/api/v2/memory').json()
 assert state['values']=={'foodBudgetToman':105000}
 assert not p.get_by_label('استفاده از حافظهٔ حساب در این گفت‌وگو').is_checked()
 assert p.locator('.bi-panel:visible').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
 choose('لغو رضایت و پاک کردن حافظه')
 p.get_by_text('حافظهٔ حساب خاموش است.',exact=True).wait_for()
 state=ctx.request.get(address+'/app/api/v2/memory').json()
 assert not state['enabled'] and state['values']=={}
 print('PASS: selective consent and revocation at 320px')
 assert not errors,errors
 core.terminate()
 core.wait(timeout=10)
 print('PASS: real Core, SQLite, reload, refund and preserved trial')
 print('PASS: edit profile, test deposit, wallet subscription')
 ctx.close()
