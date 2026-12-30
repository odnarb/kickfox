"""The native resource must never open a second Studio in an ordinary browser."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

page_path = Path(os.environ['KF_TEST_PAGE'])
assert 'host_fixture.js' not in page_path.read_text(encoding="utf-8")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    page = browser.new_page()
    page.goto(page_path.as_uri())
    expect(page.locator('body')).to_have_text('Open Kickfox-Studio.exe to use the Studio editor.')
    expect(page.locator('#app')).to_have_count(0)
    assert not page.evaluate('window.KFAudio || window.kickfoxNative || window.chrome?.webview')
    browser.close()
print('Browser access blocked before project initialization.')