"""
生成给组员测试用的免安装包（浏览器版）：解压后双击“双击启动.bat”即可，不需要安装 Node、Python 或 Rust。

- 先在项目根目录执行 npm run build，再运行本脚本；
- 产物放在项目文件夹外面：../核镜测试包/ 与 ../核镜测试包.zip；
- zip 里的密钥文件永远是空白模板；文件夹里已经粘贴过的密钥在重新生成时会保留；
- 构建产物里如果发现疑似密钥，直接报错停止。

用法（项目根目录）：python scripts/build_test_pack.py

加 --with-key：先在 ../核镜测试包/在这里粘贴密钥.txt 里粘贴密钥，再运行，会另外生成
../核镜队友包（含密钥，勿公开）.zip，队友解压后双击就是联网模式。这个压缩包只能私下发给队友，
不要传到 GitHub、网盘公开链接或交给老师的材料里。
"""

from __future__ import annotations

import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "scripts" / "testpack"
DIST = ROOT / "dist"
OUT = ROOT.parent / "核镜测试包"
ZIP = ROOT.parent / "核镜测试包.zip"
TEAM_ZIP = ROOT.parent / "核镜队友包（含密钥，勿公开）.zip"
KEY_NAME = "在这里粘贴密钥.txt"
SECRET = re.compile(rb"sk-(?:ws-)?[A-Za-z0-9]{20,}")
# 与 start.ps1 读取密钥的规则一致：跳过 # 开头的说明行
KEY_LINE = re.compile(r"^(?!\s*#).*sk-[A-Za-z0-9_\-.]{16,}", re.M)


def windows_text(path: Path, bom: bool) -> bytes:
    """bat / ps1 / txt 统一为 Windows 换行；含中文的 ps1 需要 BOM，否则自带的 PowerShell 会读成乱码"""
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n").replace("\n", "\r\n")
    return text.encode("utf-8-sig" if bom else "utf-8")


def write_zip(path: Path, files: dict[str, bytes]) -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for name, data in files.items():
            zf.writestr(f"核镜测试包/{name}", data)


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    with_key = "--with-key" in sys.argv[1:]
    if not (DIST / "index.html").exists():
        print("没有找到 dist/，请先执行 npm run build")
        return 1

    key_template = windows_text(SRC / "key.txt", bom=True)
    files: dict[str, bytes] = {
        "双击启动.bat": windows_text(SRC / "start.bat", bom=False),
        KEY_NAME: key_template,
        "先看我-使用说明.txt": windows_text(SRC / "readme.txt", bom=True),
        "app/start.ps1": windows_text(SRC / "start.ps1", bom=True),
        "app/model.json": windows_text(SRC / "model.json", bom=False),
    }
    for path in sorted(DIST.rglob("*")):
        if path.is_file():
            files["app/web/" + path.relative_to(DIST).as_posix()] = path.read_bytes()
    for path in sorted((SRC / "materials").glob("*")):
        files["测试材料/" + path.name] = path.read_bytes()
    plan = SRC / "测试方案表.xlsx"
    if plan.exists():
        files[plan.name] = plan.read_bytes()

    leaked = [name for name, data in files.items() if SECRET.search(data)]
    if leaked:
        print("发现疑似密钥，已停止：", "、".join(leaked))
        return 1

    old_key = (OUT / KEY_NAME).read_bytes() if (OUT / KEY_NAME).exists() else None
    if with_key and not (old_key and KEY_LINE.search(old_key.decode("utf-8-sig", "replace"))):
        print(f"还没有密钥：请先打开 {OUT / KEY_NAME}，在最后一行粘贴并保存，再运行一次。")
        return 1
    if OUT.exists():
        shutil.rmtree(OUT)
    for name, data in files.items():
        target = OUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(old_key if name == KEY_NAME and old_key else data)

    write_zip(ZIP, files)
    print(f"共 {len(files)} 个文件；压缩包 {ZIP.stat().st_size / 1024 / 1024:.1f} MB -> {ZIP}")
    if old_key and old_key != key_template:
        print("文件夹里保留了之前粘贴的密钥；压缩包里没有密钥。")
    if with_key:
        write_zip(TEAM_ZIP, {**files, KEY_NAME: old_key})
        print(f"队友包已带上密钥，只能私下发给队友：{TEAM_ZIP}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
