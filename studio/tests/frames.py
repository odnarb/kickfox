"""Review board, projected states, direct EQ manipulation and project isolation."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=['--disable-gpu'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.set_default_timeout(8500)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.goto((root/'Design-Review.html').as_uri())
    expect={
        'arrange':'#timeline .clip','clip':'#f-clip','mix':'#curve',
        'engineer':'[data-act=demoPass]','changes':'[data-act=keep]',
        'codex':'#linkHealth','master':'[data-act=analyze]','export':'[data-act=render]',
        'blank':'#aside [data-act=import]'
    }
    for i,(view,selector) in enumerate(expect.items()):
        page.locator('#scenes button').nth(i).click()
        page.frame_locator('#frame').locator(selector).first.wait_for(state='visible')
        child=page.locator('#frame').element_handle().content_frame()
        assert child.evaluate('designView')==view
        assert child.evaluate('!engine.playing && !token && !dbHandle'),view
        for size in (0,1,2,3):
            page.select_option('#size', index=size)
            child.wait_for_function('s=>innerWidth===s',arg=[1440,1280,1920,860][size])
            assert child.evaluate('document.body.scrollWidth<=innerWidth+1'),view
            if view=='changes':
                assert child.evaluate('proposal.edits.length>0 && !engine.playing')
                assert child.locator('[data-act=keep]').evaluate('b=>b.getBoundingClientRect().bottom<=innerHeight')
        page.select_option('#size', index=0)
        print('Verified',view)
    assert not errors,errors
    page.goto((root/'Kickfox-Studio.html').as_uri()+'?spec=mix')
    graph=page.locator('#curve')
    graph.wait_for(state='visible')
    page.wait_for_function('document.querySelector("#curve")?.anchors?.length===3')
    box=graph.bounding_box()
    x,y=graph.evaluate('c=>[c.anchors[1].x,c.anchors[1].y]')
    page.mouse.move(box['x']+x,box['y']+y)
    page.mouse.down()
    page.mouse.move(box['x']+x,box['y']+y-32,steps=4)
    page.mouse.up()
    assert page.evaluate('mix.tracks[0].mid>0 && mix.tracks[1].mid===0 && historyBack.length===1')
    page.keyboard.press('Control+z')
    assert page.evaluate('mix.tracks[0].mid===0 && !dbHandle')
    assert not errors,errors
    print('EQ drag, undo and isolated state passed')
    browser.close()
