import os, time
from playwright.sync_api import sync_playwright
W, H, FPS, SECS = 1920, 1080, 30, 10
os.makedirs('frames', exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    pg = b.new_page(viewport={'width': W, 'height': H})
    pg.goto(f'http://localhost:8765/scene.html?w={W}&h={H}')
    pg.wait_for_function('window.ready === true', timeout=60000)
    t0 = time.time()
    for i in range(FPS * SECS):
        path = f'frames/f{i:04d}.png'
        if os.path.exists(path): continue
        pg.evaluate(f'window.renderFrame({i / FPS})')
        pg.locator('canvas').screenshot(path=path)
        if i % 30 == 0: print(i, round(time.time() - t0), flush=True)
    b.close()
print('DONE', flush=True)
