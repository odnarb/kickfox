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
    generation=js('proposal.generation')
    action('tuneValue').click()
    assert js('proposal.generation') > generation
    assert js('proposal.mix.tracks[0].high===-2.4 && mix.tracks[0].high===0')
    page.wait_for_function("!proposal.measuring && matchingActive()")
    action('keep').click()
    action('stop').click()
    assert js('mix.tracks[0].high===-2.4 && mix.tracks[1].high===-1 && !mix.monitor')
    expect(page.locator('#status')).to_have_text('Draft saved')
    page.reload()
    page.wait_for_function("ready && project.passes?.length===1")
    action('decisions').click()
    button=page.locator(f'[data-act=toggleOne][data-index="{idx}"]')
    expect(button).to_contain_text("Undo to 0.0 dB")
    button.click()
    expect(button).to_contain_text("Restore -2.4 dB")
    assert js('mix.tracks[0].high===0 && mix.tracks[1].high===-1 && mix.limit')
    button.click()
    assert js('mix.tracks[0].high===-2.4 && mix.tracks[1].high===-1')
    # Undo addresses the original track even when its lane has moved.
    js("edit('Reorder', m=>m.tracks.reverse())")
    button.click()
    assert js("mix.tracks[1].high===0 && mix.tracks[0].high===-1")
    button.click()
    js("edit('Manual EQ', m=>m.tracks[1].high=2)")
    expect(button).to_be_disabled()
    expect(button.locator('..')).to_contain_text('Manual edit protected')
    js("edit('Remove', m=>m.tracks.pop())")
    expect(button).to_be_disabled()
    expect(button.locator('..')).to_contain_text('Removed clip')
    js("historyMove(true);historyMove(true)")
    expect(button).to_be_enabled()
    # A newly entered fade can leave too little room for restoring an old one.
    fade=js("selectedPass.changes.findIndex(c=>c.key==='fadeOut')")
    handle=page.locator(f'[data-act=toggleOne][data-index="{fade}"]')
    handle.click()
    js("""edit('Long fade', m=>{
      const t=targetOf(selectedPass.changes.find(c=>c.key==='fadeOut'),m)
      t.fadeIn=span(t)
    })""")
    previous=js("mixRevision")
    handle.click()
    expect(page.locator('#toast')).to_contain_text("conflicts")
    assert js("mixRevision")==previous
    # Selection and per-control undo must restore absent fields, including after reload.
    js("""proposalStart(KFGuide.parse(JSON.stringify({edits:[
      {track:'T1',threshold:-18,midHz:1250,compress:20},
      {track:'master',ceiling:-1,limiterRelease:120}
    ]}),mix,selection),false)""")
    expect(page.locator('.reviewList')).to_contain_text('legacy compression')
    expect(page.locator('.reviewList')).to_contain_text('true peak limiting')
    def review_index(key):
        return js('key=>proposal.edits.findIndex(c=>c.key===key)',key)
    threshold, ceiling, freq = map(review_index,['threshold','ceiling','midHz'])
    for i in [threshold,ceiling]:
        page.uncheck(f'[data-edit="{i}"]')
    assert js("!('threshold' in proposal.mix.tracks[0]) && !('ceiling' in proposal.mix)")
    expect(page.locator('.reviewList')).to_contain_text('Inactive until')
    for i in [threshold,ceiling]:
        page.check(f'[data-edit="{i}"]')
    page.locator(f'[data-act=fineTune][data-index="{freq}"]').click()
    page.fill('#f-adjust','1400')
    action('tuneValue').click()
    action('keep').click()
    expect(page.locator('#status')).to_have_text('Draft saved')
    page.reload()
    page.wait_for_function("ready && project.passes?.[0]?.changes.some(c=>c.key==='threshold')")
    action('decisions').click()
    for i in [threshold,ceiling,freq]:
        page.locator(f'[data-act=toggleOne][data-index="{i}"]').click()
    assert js("!('threshold' in mix.tracks[0]) && !('midHz' in mix.tracks[0]) && !('ceiling' in mix) && mix.limiterRelease===120")
    for i in [threshold,ceiling,freq]:
        page.locator(f'[data-act=toggleOne][data-index="{i}"]').click()
    assert js("mix.tracks[0].threshold===-18 && mix.tracks[0].midHz===1400 && mix.ceiling===-1")
    assert js("""() => {
      const restored=validPasses(JSON.parse(JSON.stringify(project.passes)))
      const threshold=restored[0].changes.find(c=>c.key==='threshold')
      return !Object.hasOwn(threshold,'before') && threshold.after===-18
    }""")
    js("""edit('Prepare demo',m=>{m.tracks[0].fadeIn=0;m.tracks[0].high=1;m.tracks[1].fadeIn=0})""")
    js("foxfirePass(false)")
    assert js("proposal.mix.tracks[0].threshold===-18 && proposal.mix.tracks[0].midHz===1400 && proposal.mix.ceiling===-1 && proposal.mix.limiterRelease===120")
    assert not errors, errors
    print('Prepared mix, monitor matching, manual overrides, durable undo and restore passed.')
    browser.close()
