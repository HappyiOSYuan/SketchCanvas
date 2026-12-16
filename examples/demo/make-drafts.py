#!/usr/bin/env python3
"""生成 demo 包的三张示意草稿图（灰框 + 导航标题），需要 Pillow。运行：python3 make-drafts.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W, H = 750, 1334
OUT = Path(__file__).resolve().parent / 'drafts'
FONT = '/System/Library/Fonts/STHeiti Light.ttc'


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except OSError:
        return ImageFont.load_default()


def page(name, title, rows, right=None, bottom=None):
    im = Image.new('RGB', (W, H), '#f2f2f7')
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 176], fill='#ffffff')
    d.line([0, 176, W, 176], fill='#d1d1d6', width=2)
    tw = d.textlength(title, font=font(40))
    d.text(((W - tw) / 2, 108), title, fill='#000000', font=font(40))
    d.text((32, 110), '<', fill='#007aff', font=font(44))
    if right:
        rw = d.textlength(right, font=font(32))
        d.text((W - 32 - rw, 112), right, fill='#007aff', font=font(32))
    y = 216
    for label in rows:
        d.rounded_rectangle([24, y, W - 24, y + 120], radius=16, fill='#ffffff', outline='#d1d1d6', width=2)
        d.text((56, y + 38), label, fill='#3a3a3c', font=font(32))
        y += 144
    if bottom:
        d.rounded_rectangle([48, H - 200, W - 48, H - 100], radius=50, fill='#c7c7cc')
        bw = d.textlength(bottom, font=font(34))
        d.text(((W - bw) / 2, H - 175), bottom, fill='#ffffff', font=font(34))
    im.save(OUT / f'{name}.png')


OUT.mkdir(parents=True, exist_ok=True)
page('NoteList', '便签', ['买牛奶', '周五开会', '给妈妈打电话', '读书笔记', '周末计划'])
page('NoteDetail', '便签详情', ['标题：买牛奶', '内容：下班路过超市，买两盒', '更新时间：2026-01-01 09:00'], right='编辑')
page('NoteEdit', '编辑便签', ['标题', '内容'], right='保存')
