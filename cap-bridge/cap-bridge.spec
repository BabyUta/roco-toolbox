# -*- mode: python ; coding: utf-8 -*-
# 抓包引擎：
#   主 = Raw Socket + SIO_RCVALL(RCVALL_IPLEVEL)。
#        走 Windows 自带 tcpip.sys，不加载任何第三方 .sys —— 不会被安全软件
#        判成「漏洞驱动」，也不需要安装任何东西。
#   次 = Npcap（机器已装就自动优先用，质量最好；我们不安装也不分发它，
#        因为免费版禁再分发、且 /S 静默安装只有 Npcap OEM 才有）
#   备 = WinDivert 2.x（免安装，但 WinDivert64.sys 在 BYOVD 黑名单里，大概率被拦）
#
# 打包内容：
#   binaries -> windivert_lib/*   WinDivert 的 dll + 32/64 位 sys（兜底用）
#   注意：不要把 Npcap 安装包打进来，免费版授权禁止再分发。
#
# runtime_tmpdir = 'cap-bridge-mei'
#     不用系统 %TEMP%\_MEIxxxxxx，而是解压到 exe 同级目录的子目录。
#     优点：
#       1) 退出清理时不会被安全软件后台扫描锁住，不再弹 "Failed to remove temporary directory"
#       2) 调试时可以直接看解压后的资源（脚本 + dll）
#     缺点：
#       1) exe 同级会多一个 cap-bridge-mei 目录（运行时才出现，结束会被清掉）
#       2) exe 所在目录需要写权限（一般是用户目录或自己解压的目录，没问题）
#
# runtime_hook 也会在退出时静默清理这个目录（即使 PyInstaller 自己清理失败也不报错）。
#
# icon = cap-bridge.ico
#     exe 图标（资源管理器 / 任务栏 / 快捷方式都读它），内含 16~256 共 7 个尺寸。
#     这是**构建产物**，源图是同目录的 icon-source.png（1024×1024 PNG）。
#     要换图标：替换 icon-source.png，再用 Pillow 重新生成 ico ——
#         python -c "from PIL import Image; \
#           im=Image.open('icon-source.png').convert('RGBA'); \
#           im.save('cap-bridge.ico', format='ICO', \
#             sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])"
#     ⚠ 路径是相对 spec 的，所以打包时要在本目录执行（见 README 的打包命令）。

a = Analysis(
    ['cap-bridge.py'],
    pathex=[],
    binaries=[
        ('windivert_lib/WinDivert.dll', '.'),
        ('windivert_lib/WinDivert64.sys', '.'),
        ('windivert_lib/WinDivert32.sys', '.'),
    ],
    datas=[],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=['runtime_hook_cleanup.py'],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='cap-bridge',
    icon='cap-bridge.ico',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir='cap-bridge-mei',
    # console=False：无窗口后台运行。启动/失败用系统 MessageBox 提示；
    # 退出提示改由网页弹窗负责（后端只写日志，不再弹原生框）。
    # 驱动安装/卸载 + 服务状态通过本地 HTTP API 暴露给网页调用。
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)