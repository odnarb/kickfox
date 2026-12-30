"""Test the prepared mix, an individual revision, and durable per-setting undo."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    page=browser.new_page(viewport={'width':1280,'height':720})
    errors=[]
    page.on('pageerror',lambda err: errors.append(str(err)))
    page.set_default_timeout(7000)
    page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    page.goto(Path(os.environ['KF_TEST_PAGE']).as_uri())
    page.wait_for_function('ready')
    js=page.evaluate
    def action(name):
        return page.locator('[data-act="'+name+'"]').first
    action('ai').click()
    action('demoPass').click()
    assert js('proposal && proposal.mix.limit && proposal.focus[0]===14 && engine.playing')
    action('reviewScope').click()
    assert js('!loop && engine.position < 2')
    action('reviewScope').click()
    assert js('loop && engine.position >= 14')
    action('measureAB').click()
    expect(page.locator('#match')).to_be_enabled(timeout=15000)
    print('A/B', js('proposal.measurement'))
    page.check('#match')
    assert js('audible().monitor < -.5 && !mix.monitor')
    idx=js('proposal.edits.findIndex(c=>c.key==="high")')
    page.locator(f'[data-act=fineTune][data-index="{idx}"]').click()
    page.fill('#f-adjust','-2.4')
    action('tuneValue').click()
    assert js('!proposal.measurement && proposal.mix.tracks[0].high===-2.4 && mix.tracks[0].high===0')
    action('keep').click()
    action('stop').click()
    assert js('mix.tracks[0].high===-2.4 && mix.tracks[1].high===-1 && !mix.monitor')
    expect(page.locator('#status')).to_have_text('Draft saved')
    page.reload()
    page.wait_for_function("ready && project.passes?.length===1")
    action('decisions').click()
    button=page.locator(f'[data-act=toggleOne][data-index="{idx}"]')
    button.click()
    assert js('mix.tracks[0].high===0 && mix.tracks[1].high===-1 && mix.limit')
    button.click()
    assert js('mix.tracks[0].high===-2.4 && mix.tracks[1].high===-1')
    assert not errors, errors
    print('Prepared mix, monitor matching, manual overrides, durable undo and restore passed.')
    browser.close()
