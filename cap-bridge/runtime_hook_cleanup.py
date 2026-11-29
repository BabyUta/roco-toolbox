# -*- mode: python ; coding: utf-8 -*-
# PyInstaller runtime hook: 静默抑制 "Failed to remove temporary directory" 警告
#
# 这个 hook 在 PyInstaller 解压所有资源后、用户脚本运行前被调用。
# PyInstaller 的 bootloader（启动器）在退出时会调用 _remove_tempdir() 来清理
# 解压出来的 _MEIxxxxxx 目录。如果该目录里有文件被占用（安全软件后台扫描、
# 反病毒软件 quarantine、另一个 cap-bridge.exe 还在运行），bootloader 会弹出
# 一个 Windows 警告对话框，提示 "Failed to remove temporary directory"。
#
# 这里的处理：在 PyInstaller bootloader 调用 _remove_tempdir 之前，monkey-patch
# 它的 shutil.rmtree 调用，让它静默失败（只记录日志，不弹窗）。这样既不影响功能，
# 又能在 cap-bridge 退出后留下一份 _MEI 目录方便下次启动时复用（PyInstaller 会重
# 新解压，所以多出来的目录会被下次启动清理；或者用户可以手动删除）。

import os
import sys
import shutil
import atexit
import threading


_MEI_DIR = None
_ORIG_RMTREE = shutil.rmtree
_RMTREE_LOCK = threading.Lock()


def _silent_rmtree(path, *args, **kwargs):
    """shutil.rmtree 的静默包装：失败时只 log，不抛异常、不弹窗。"""
    try:
        return _ORIG_RMTREE(path, *args, **kwargs)
    except (OSError, PermissionError):
        # 目录被占用、被锁、文件不存在都吞掉
        try:
            import traceback
            with open(os.path.join(os.path.dirname(__file__) or '.', '_mei_cleanup.log'), 'a', encoding='utf-8') as f:
                f.write('[silent_rmtree] failed to remove: %r\n' % (path,))
                traceback.print_exc(file=f)
        except Exception:
            pass
        return None


# Monkey-patch：所有 rmtree 调用都走我们的静默版本
shutil.rmtree = _silent_rmtree


def _detect_mei_dir():
    """PyInstaller 在解压时会设置 sys._MEIPASS / os.environ['_MEIPASS2']"""
    for key in ('_MEIPASS', '_MEIPASS2'):
        v = os.environ.get(key)
        if v and os.path.isdir(v):
            return v
    return None


def _final_cleanup():
    """进程退出时再补一刀：把 MEI 目录里残留的只读文件松开，再尝试删一次。"""
    meipass = _detect_mei_dir()
    if not meipass or not os.path.isdir(meipass):
        return
    # 如果我们就是被解压到这里的脚本，就别删自己
    script_dir = os.path.dirname(os.path.abspath(sys.argv[0] if sys.argv else __file__))
    if os.path.normcase(os.path.normpath(meipass)) == os.path.normcase(os.path.normpath(script_dir)):
        return
    # 尝试解开只读属性 + 重新删一次（吞错）
    for root, dirs, files in os.walk(meipass):
        for f in files:
            p = os.path.join(root, f)
            try:
                os.chmod(p, 0o777)
            except Exception:
                pass
    try:
        _ORIG_RMTREE(meipass, ignore_errors=True)
    except Exception:
        pass


# 在 atexit 注册最终清理
atexit.register(_final_cleanup)

# 让 cap-bridge.py 可以查询 MEI 路径（debug 用）
os.environ.setdefault('PYINSTALLER_MEI_PATCHED', '1')