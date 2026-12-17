"""在 Windows 桌面选择已有素材目录，取消时不输出路径。"""
from pathlib import Path
from tkinter import Tk, filedialog


if __name__ == '__main__':
    root = Tk()
    root.withdraw()
    root.attributes('-topmost', True)
    try:
        selected = filedialog.askdirectory(parent=root, title='选择数据集目录', mustexist=True)
        if selected:
            print(Path(selected), end='')
    finally:
        root.destroy()
