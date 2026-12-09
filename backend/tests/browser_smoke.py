"""Opt-in end-to-end smoke test against a running local server."""

import os
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

URL = os.environ.get("YARD_URL", "http://127.0.0.1:8765")
with sync_playwright() as pw:
    executable = os.environ.get("CHROMIUM_PATH")
    browser = pw.chromium.launch(
        executable_path=executable, headless=True, args=["--enable-unsafe-swiftshader"]
    )
    page = browser.new_page(
        viewport={"width": 1440, "height": 1050}, device_scale_factor=1
    )
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(URL)
    page.wait_for_load_state("networkidle")
    expect(page.locator(".map canvas")).to_have_count(8, timeout=60000)
    expect(page.locator(".map canvas")).to_have_count(8)
    baseline_map = page.locator('[data-perspective="overhead"] .mapcard.B .map')
    baseline_map.get_by_role("button", name="全屏查看").click()
    expanded_map = page.locator(".map.expanded")
    expect(expanded_map.get_by_label("全屏回放时钟")).to_be_visible()
    expanded_map.get_by_role("button", name="退出全屏").click()
    expect(expanded_map).to_have_count(0)
    if os.environ.get("YARD_SCREENSHOT"):
        page.screenshot(path=os.environ["YARD_SCREENSHOT"], full_page=True)
    expect(page.locator("#vehicle-tables")).to_be_hidden()
    page.get_by_role("tab",name="调度设置").click()
    page.get_by_label("演示场景").select_option("partner-delay-35m")
    expect(page.get_by_role("tab",name="场站回放")).to_have_attribute("aria-selected","true")
    page.get_by_label("推演时钟").fill("60")
    page.get_by_role("tab", name="逐车时刻表").click()
    expect(page.locator("tbody tr")).to_have_count(4)
    expect(page.locator(".tablebox.B tbody tr").first).to_contain_text("14:05")
    expect(page.locator(".tablebox.C tbody tr").first).to_contain_text("13:30")
    expect(page.locator(".tablebox.C tbody tr").first).to_contain_text("S1 作业中")
    page.locator(".tablebox.C tbody tr").first.click()
    expect(page.get_by_role("dialog")).to_contain_text("例行维保")
    page.keyboard.press("Escape")
    page.get_by_role("tab", name="场站回放").click()
    page.get_by_role("button", name="播放", exact=True).click()
    page.get_by_role("button", name="暂停", exact=True).click()
    original = page.url
    page.get_by_role("tab", name="调度设置").click()
    page.get_by_role("button", name="提交并推演").click()
    page.wait_for_function("prior=>location.href!==prior", arg=original)
    expect(page.locator(".error")).to_have_count(0)
    page.get_by_label("推演时钟").fill("30")
    page.get_by_role("tab", name="调度设置").click()
    page.get_by_role("button", name="新车插单").click()
    page.get_by_label("从方案 C 当前时刻重排").check()
    page.get_by_role("button", name="提交并推演").click()
    expect(page.locator(".map canvas:visible").first).to_be_visible()
    page.get_by_role("tab", name="调度设置").click()
    page.get_by_label("调度策略").fill("1")
    latest = page.url
    page.get_by_role("button", name="仅重算策略").click()
    expect(page).not_to_have_url(latest, timeout=30000)
    page.reload()
    expect(page.locator(".map canvas:visible").first).to_be_visible()
    page.get_by_role("tab", name="运行记录", exact=True).click()
    expect(page.locator("#view-history")).to_contain_text("双车校验")
    page.locator("#view-history").get_by_role("button").filter(
        has_text=original.split("#")[1][:8]
    ).click()
    page.wait_for_url(original)
    page.reload()
    page.get_by_role("tab",name="优化分析").click()
    page.get_by_role("button", name="查看指标").click()
    expect(page.get_by_role("dialog")).to_contain_text("最大单车延误")
    page.keyboard.press("Escape")
    page.get_by_role("tab",name="调度设置").click()
    with page.expect_download() as exported:
        page.get_by_label("导出场景").click()
    payload = json.loads(Path(exported.value.path()).read_text(encoding="utf-8"))
    payload["vehicles"][1]["deadline"] = 70
    page.locator("input[type=file]").set_input_files(
        {
            "name": "deadline.json",
            "mimeType": "application/json",
            "buffer": json.dumps(payload).encode(),
        }
    )
    expect(page.locator(".mapcard.C").first).to_contain_text("已证无解")
    expect(page.locator(".mapcard.B").first).to_contain_text("部分未排")
    page.set_viewport_size({"width": 390, "height": 844})
    expect(page.locator(".mapcard.C").first).to_be_visible()
    expect(page.locator(".mapcard.B").first).to_be_visible()
    page.get_by_label("第3排对比视角（方案 B）").select_option("bay")
    expect(page.get_by_label("第3排对比视角（方案 C）")).to_have_value("bay")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    assert not errors, errors
    print(
        "PASS: comparison, clock, vehicle detail, delay, insert, policy, saved replay and mobile width"
    )
    browser.close()
