# -*- coding: utf-8 -*-
"""在 cc-switch 里新增一个 Codex 供应商「DuMate」（走本机 bridge）。

用法（先关闭 cc-switch 客户端，再执行）：
    python install-ccswitch.py
环境变量：
    DUMATE_BRIDGE_KEY    默认 dumate-local-key
    DUMATE_BRIDGE_PORT   默认 8787
    DUMATE_BRIDGE_MODEL  默认 glm-54
会先把 cc-switch.db 备份为 cc-switch.db.bak-时间戳。
"""
import json
import os
import shutil
import sqlite3
import sys
import time
import uuid

DB = os.path.join(os.path.expanduser("~"), ".cc-switch", "cc-switch.db")
KEY = os.environ.get("DUMATE_BRIDGE_KEY", "dumate-local-key")
PORT = os.environ.get("DUMATE_BRIDGE_PORT", "8787")
MODEL = os.environ.get("DUMATE_BRIDGE_MODEL", "glm-54")


def check():
    """只读检查：是否已存在名为 DuMate 的 Codex 供应商。输出 JSON。"""
    exists = False
    if os.path.exists(DB):
        con = sqlite3.connect("file:" + DB + "?mode=ro", uri=True)
        try:
            row = con.execute(
                "select count(*) from providers where app_type='codex' and name='DuMate'"
            ).fetchone()
            exists = bool(row and row[0])
        except sqlite3.Error:
            exists = False
        finally:
            con.close()
    print(json.dumps({"exists": exists}))


def main():
    if "--check" in sys.argv:
        return check()
    if not os.path.exists(DB):
        sys.exit("cc-switch db not found: " + DB)
    backup = DB + ".bak-" + time.strftime("%Y%m%d%H%M%S")
    shutil.copy2(DB, backup)
    config = (
        'model_provider = "dumate"\n'
        'model = "%s"\n'
        'disable_response_storage = true\n\n'
        '[model_providers.dumate]\n'
        'name = "DuMate"\n'
        'base_url = "http://127.0.0.1:%s/v1"\n'
        'wire_api = "chat"\n'
        'requires_openai_auth = true\n'
    ) % (MODEL, PORT)
    settings = json.dumps({"auth": {"OPENAI_API_KEY": KEY}, "config": config}, ensure_ascii=False)
    provider_id = "dumate-codex-" + uuid.uuid4().hex[:12]
    con = sqlite3.connect(DB)
    with con:
        con.execute(
            "insert or replace into providers "
            "(id, app_type, name, settings_config, website_url, category, created_at, sort_index, notes, meta, is_current, in_failover_queue) "
            "values (?,?,?,?,?,?,?,?,?,?,0,0)",
            (
                provider_id,
                "codex",
                "DuMate",
                settings,
                "https://cloud.baidu.com/product/dumate.html",
                "third_party",
                int(time.time() * 1000),
                999,
                "本机 DuMate 客户端额度桥接，需先启动 bridge",
                "{}",
            ),
        )
    con.close()
    print("backup:", backup)
    print("provider id:", provider_id)
    print("done. 打开 cc-switch，在 Codex 供应商里选择「DuMate」即可。")


if __name__ == "__main__":
    main()
