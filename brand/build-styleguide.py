"""组装离线 VI 手册；Markdown 转换使用 Pandoc，不实现另一套 Markdown 引擎。"""
import argparse
import base64
import hashlib
import html
from html.parser import HTMLParser
import mimetypes
from pathlib import Path
import re
import subprocess

CONTRACT_FIELDS = ('名称与摘要', '用途与禁用场景', '结构', '变体', '状态矩阵', '属性表', '设计变量绑定', '设计—代码映射', '无障碍要求', '负责人与变更记录')

class Inventory(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.ids, self.variants, self.states, self.resources = [], set(), set(), []
        self.feed(text)
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if 'id' in a:
            self.ids.append(a['id'])
        if 'data-variant' in a:
            self.variants.add(a['data-variant'])
        if 'data-state' in a:
            self.states.update(a['data-state'].split())
        for name in ('src', 'poster', 'srcset', 'data'):
            if a.get(name):
                self.resources.append(a[name])
        if tag == 'link' and a.get('href'):
            self.resources.append(a['href'])
    handle_startendtag = handle_starttag


def safe_file(root, relative):
    p = root / relative
    if p.is_symlink() or not p.is_file() or not p.resolve().is_relative_to(root.resolve()):
        raise ValueError(f'资源不在规范包内或不是普通文件：{relative}')
    return p


def data_uri(path):
    mime = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    return f'data:{mime};base64,' + base64.b64encode(path.read_bytes()).decode()


def inline_resources(text, root):
    def resource(url):
        if url.startswith(('data:', '#')):
            return url
        if re.match(r'[a-zA-Z][\w+.-]*:|//|/', url):
            raise ValueError(f'正式规范禁止外部资源：{url}')
        return data_uri(safe_file(root, url))
    text = re.sub(r'\b(src|poster)\s*=\s*([\'"])(.*?)\2', lambda m: f'{m[1]}={m[2]}{resource(m[3])}{m[2]}', text)
    text = re.sub(r'url\(\s*[\'"]?([^\)\'\"]+)[\'"]?\s*\)', lambda m: f'url("{resource(m[1].strip())}")', text)
    if re.search(r'@import\b', text, re.I):
        raise ValueError('不允许 @import；将字体与样式纳入本地源文件')
    return text


def slots(source, kind):
    found = re.findall(r'<template\s+data-' + kind + r'="([\w-]+)"\s*>(.*?)</template>', source, re.S)
    if len(found) != len(dict(found)):
        raise ValueError(f'重复预览：{kind}')
    return dict(found)


def sections(spec, kind):
    result = {}
    matches = list(re.finditer(r'^(#{2,6})\s+(.+?)\s+\{#' + kind + r'-([\w-]+)\}\s*$', spec, re.M))
    for m in matches:
        following = re.search(r'^#{1,' + str(len(m[1])) + r'}\s', spec[m.end():], re.M)
        end = m.end() + following.start() if following else len(spec)
        if m[3] in result:
            raise ValueError(f'重复契约：{kind}-{m[3]}')
        result[m[3]] = (m[0], spec[m.end():end], m[2])
    return result


def check_contracts(spec, previews):
    for kind in ('component', 'pattern'):
        definitions, samples = sections(spec, kind), slots(previews, kind)
        if not definitions:
            raise ValueError(f'至少需要一个 {kind} 契约和实际预览')
        if set(definitions) != set(samples):
            raise ValueError(f'{kind} 契约和预览不对应：{sorted(set(definitions) ^ set(samples))}')
        for key, (_, body, _) in definitions.items():
            if kind != 'component':
                continue
            fields = dict(re.findall(r'^\|\s*([^|\n]+?)\s*\|\s*(.*?)\s*\|\s*$', body, re.M))
            missing = [f for f in CONTRACT_FIELDS if not fields.get(f)]
            if missing:
                raise ValueError(f'{key} 契约缺字段：{missing}')
            sample = Inventory(samples[key])
            for field, actual in (('变体', sample.variants), ('状态矩阵', sample.states)):
                expected = set(re.findall(r'`([\w-]+)`', fields[field]))
                if not expected or expected != actual:
                    raise ValueError(f'{key} {field}与预览不对应：定义 {sorted(expected)}，预览 {sorted(actual)}')


def token_table(css):
    if re.search(r'@import\b', css, re.I):
        raise ValueError('不允许 @import 外部样式')
    values = dict(re.findall(r'(--[\w-]+)\s*:\s*([^;{}]+);', css))
    core = {'bg','surface','text','text-muted','border','accent','font-display','font-body','radius','max-width','ease','motion-level'}
    absent = {f'--{key}' for key in core} - values.keys()
    if absent:
        raise ValueError(f'核心 Token 缺失：{sorted(absent)}')
    missing = set(re.findall(r'var\(\s*(--[\w-]+)', css)) - values.keys()
    if missing:
        raise ValueError(f'未定义的 Token：{sorted(missing)}')
    annotated = []
    base_match = re.search(r':root\s*\{([^{}]*)\}', css, re.S)
    if not base_match:
        raise ValueError('需要首个基础 :root 声明')
    base = dict(re.findall(r'(--[\w-]+)\s*:\s*([^;{}]+);', base_match[1]))
    if {f'--{key}' for key in core} - base.keys():
        raise ValueError('核心 Token 必须全部位于首个基础 :root 中')
    for block in re.finditer(r'([^{}]+)\{([^{}]*)\}', css, re.S):
        scope = block[1].strip().split('\n')[-1]
        local = dict(re.findall(r'(--[\w-]+)\s*:\s*([^;{}]+);', block[2]))
        for annotation,name,raw in re.findall(r'/\*\s*@token\s+(.*?)\*/\s*(--[\w-]+)\s*:\s*([^;{}]+);', block[2], re.S):
            annotated.append((annotation,name,raw,{**base,**local},scope))
    if values.keys() != {row[1] for row in annotated}:
        raise ValueError('每个 Token 必须有 @token 类型、语义、用途、禁用说明')
    def resolve(name, context, chain=()):
        if name in chain:
            raise ValueError(f'Token 循环引用：{name}')
        if name not in context:
            raise ValueError(f'Token 在当前作用域中不可解析：{name}')
        return re.sub(r'var\(\s*(--[\w-]+)\s*\)', lambda m: resolve(m[1], context, (*chain, name)), context[name])
    rows = []
    for annotation, name, raw, context, scope in annotated:
        parts = [v.strip() for v in annotation.split('|')]
        if len(parts) != 4 or any(not v for v in parts):
            raise ValueError(f'{name} 的 @token 必须含类型、语义、用途、禁用说明')
        kind, meaning, use, avoid = parts
        allowed = {'color','space','radius','shadow','font','size','weight','line','duration','ease','layer','value'}
        if kind not in allowed:
            raise ValueError(f'{name} 未知可视化类型：{kind}')
        sample = {'font':'Aa 字体', 'size':'Aa 字阶', 'weight':'字重', 'line':'行高<br>行高', 'layer':html.escape(raw.strip()), 'value':html.escape(raw.strip())}.get(kind, '<i></i>')
        rows.append(f'<div class="vi-token" data-token="{name[2:]}"><div class="vi-sample vi-{kind}" style="--sample:{html.escape(resolve(name, context), quote=True)}">{sample}</div><div><code>{name}</code><p>{html.escape(meaning)}（{html.escape(scope)}） · 用于：{html.escape(use)} · 禁用于：{html.escape(avoid)}</p></div><div><code>{html.escape(raw.strip())}</code><small>解析：{html.escape(resolve(name, context))}</small></div></div>')
    return ''.join(rows)


GUIDE_CSS = '''
.vi-guide{max-width:var(--max-width,1200px);margin:auto;padding:24px;font-family:var(--font-body,system-ui);color:var(--text,#222);background:var(--bg,#fff)}
.vi-guide *:not(.vi-preview *, .vi-pattern *){box-sizing:border-box}.vi-guide header:not(.vi-preview *, .vi-pattern *){display:flex;gap:16px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--border,#ddd);padding-bottom:16px}
.vi-guide header h1:not(.vi-preview *, .vi-pattern *){margin:0;font-family:var(--font-display,inherit)}.vi-guide header p:not(.vi-preview *, .vi-pattern *){margin:0}.vi-toc{display:flex;flex-wrap:wrap;gap:8px 16px;padding:16px 0}.vi-toc a{font-size:13px;color:inherit}
.vi-guide-search{margin:16px 0;width:100%;padding:10px;border:1px solid var(--border,#ddd);background:var(--surface,#fff);color:inherit;font:inherit}
.vi-guide-search:focus-visible,.vi-guide a:focus-visible:not(.vi-preview *, .vi-pattern *),.vi-guide summary:focus-visible:not(.vi-preview *, .vi-pattern *){outline:2px solid var(--accent,#333);outline-offset:3px}
.vi-guide a:hover:not(.vi-preview *, .vi-pattern *),.vi-guide summary:hover:not(.vi-preview *, .vi-pattern *){text-decoration:underline}.vi-guide h2:not(.vi-preview *, .vi-pattern *){margin-top:40px}.vi-guide h3:not(.vi-preview *, .vi-pattern *){margin-top:28px}.vi-guide p:not(.vi-preview *, .vi-pattern *){line-height:1.7}
.vi-guide .vi-contract-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px;margin:20px 0}.vi-guide .vi-contract-pair>*{min-width:0}
.vi-guide .vi-preview{border:1px solid var(--border,#ddd);border-radius:var(--radius,8px);padding:20px;background:var(--surface,#fff)}
.vi-guide table:not(.vi-preview *, .vi-pattern *){border-collapse:collapse;width:100%;font-size:14px}.vi-guide td:not(.vi-preview *, .vi-pattern *),.vi-guide th:not(.vi-preview *, .vi-pattern *){border:1px solid var(--border,#ddd);padding:8px;text-align:left;overflow-wrap:anywhere}.vi-guide pre:not(.vi-preview *, .vi-pattern *){white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}.vi-guide code:not(.vi-preview *, .vi-pattern *){overflow-wrap:anywhere}
.vi-guide details:not(.vi-preview *, .vi-pattern *){margin-block:12px}.vi-guide summary:not(.vi-preview *, .vi-pattern *){cursor:pointer;padding:8px}.vi-guide .vi-token{display:grid;grid-template-columns:120px minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:center;border-bottom:1px solid var(--border,#ddd);padding:16px 0}.vi-guide .vi-token p{font-size:12px}.vi-guide small:not(.vi-preview *, .vi-pattern *){display:block;color:var(--text-muted,#555)}
.vi-guide .vi-sample{min-height:48px;display:grid;align-items:center;justify-items:start}.vi-guide .vi-color{background:var(--sample);border:1px solid var(--border,#ddd)}.vi-guide .vi-space i{width:var(--sample);height:12px;background:var(--accent,#222)}.vi-guide .vi-radius i{width:48px;height:48px;background:var(--accent,#222);border-radius:var(--sample)}.vi-guide .vi-shadow i{width:48px;height:48px;background:var(--surface,#fff);box-shadow:var(--sample)}
.vi-guide .vi-font{font-family:var(--sample)}.vi-guide .vi-size{font-size:var(--sample)}.vi-guide .vi-weight{font-weight:var(--sample)}.vi-guide .vi-line{line-height:var(--sample)}
.vi-guide .vi-duration i,.vi-guide .vi-ease i{width:32px;height:32px;background:var(--accent,#222)}.vi-guide .vi-duration:hover i{opacity:.35;transition:opacity var(--sample) var(--ease,linear)}.vi-guide .vi-ease:hover i{opacity:.35;transition:opacity var(--duration-base,150ms) var(--sample)}
.vi-guide .vi-variant-name{display:block;font:12px var(--font-body,system-ui);color:var(--text-muted,#555);margin-bottom:8px}.vi-guide .vi-pattern{margin:20px 0}.vi-guide [hidden]{display:none!important}
@media(max-width:700px){.vi-guide{padding:16px}.vi-guide .vi-contract-pair{grid-template-columns:1fr}.vi-guide .vi-token{grid-template-columns:80px minmax(0,1fr)}.vi-guide .vi-token>div:last-child{grid-column:2}}
@media(prefers-reduced-motion:reduce){.vi-guide .vi-duration i,.vi-guide .vi-ease i{transition:none!important}}
'''

SEARCH_JS = '''
const search=document.getElementById('vi-guide-search');
const status=document.getElementById('vi-search-status');
const results=document.getElementById('vi-search-results');
search.addEventListener('input',()=>{
 const q=search.value.trim().toLocaleLowerCase();results.replaceChildren();
 document.querySelectorAll('.vi-source').forEach(e=>{e.hidden=false;e.open=!!q&&e.textContent.toLocaleLowerCase().includes(q)});
 if(!q){status.textContent='';return}
 const targets=[...document.querySelectorAll('#vi-document h2,#vi-document h3,#vi-document p,#vi-document td,#vi-document li,.vi-source')].filter(e=>e.textContent.toLocaleLowerCase().includes(q));
 status.textContent=`找到 ${targets.length} 处，显示前 ${Math.min(targets.length,30)} 处。`;
 targets.slice(0,30).forEach((target,i)=>{const li=document.createElement('li');const button=document.createElement('button');button.type='button';button.textContent=target.dataset.source||target.textContent.trim().slice(0,100);button.addEventListener('click',()=>{for(let e=target;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;target.scrollIntoView({block:'center'});target.setAttribute('tabindex','-1');target.focus({preventScroll:true})});li.append(button);results.append(li)});
});
'''



def render(root):
    root = root.resolve()
    spec = safe_file(root, 'VI-设计规范.md').read_text()
    css = safe_file(root, 'vi.css').read_text()
    previews = safe_file(root, 'src/previews.html').read_text()
    icon = data_uri(safe_file(root, 'favicon.svg'))
    safe_file(root, 'build-styleguide.py')
    metadata = {}
    for key in ('title','version','status','date'):
        m = re.search(r'^' + key + r':\s*(.+)$', spec, re.M)
        if not m:
            raise ValueError(f'规范元信息缺少 {key}')
        metadata[key] = m[1].strip('"\'')
    check_contracts(spec, previews)
    tokens = token_table(css)
    source_paths = [root/'VI-设计规范.md', root/'vi.css', root/'favicon.svg', root/'build-styleguide.py']
    if (root/'生成.command').exists():
        source_paths.append(safe_file(root, '生成.command'))
    source_paths += sorted((root/'src').rglob('*'))
    source_paths = [safe_file(root, p.relative_to(root)) for p in source_paths if p.is_file()]
    sources = []
    for p in source_paths:
        rel = p.relative_to(root).as_posix()
        try:
            text = p.read_text()
        except UnicodeDecodeError:
            text = data_uri(p)
        sources.append(f'<details class="vi-source" data-source="{html.escape(rel)}" data-sha256="{hashlib.sha256(p.read_bytes()).hexdigest()}"><summary>{html.escape(rel)}</summary><pre><code>{html.escape(text)}</code></pre></details>')
    # Pandoc is the existing converter; this script only pairs contracts/previews and embeds sources.
    converted = subprocess.run(['pandoc','--from=markdown','--to=html5','--wrap=none'], input=spec, text=True, capture_output=True, check=True).stdout
    converted = re.sub(r'^<h1[^>]*>.*?</h1>\s*', '', converted, count=1, flags=re.S)
    for kind in ('component','pattern'):
        for key, sample in slots(previews, kind).items():
            pattern = r'(<h([2-6]) id="' + kind + '-' + re.escape(key) + r'">.*?</h\2>)(.*?)(?=<h[1-3]\b|\Z)'
            def pair(m):
                if kind == 'pattern':
                    return m[1] + '<div class="vi-pattern">' + sample + '</div>' + m[3]
                return m[1] + '<div class="vi-contract-pair"><div class="vi-preview" data-component="' + key + '">' + sample + '</div><div>' + m[3] + '</div></div>'
            converted, count = re.subn(pattern, pair, converted, count=1, flags=re.S)
            if count != 1:
                raise ValueError(f'找不到渲染后的契约：{kind}-{key}')
    styles = css + '\n' + GUIDE_CSS + '\n' + '\n'.join(p.read_text() for p in source_paths if p.suffix=='.css' and p.name!='vi.css')
    scripts = '\n'.join(p.read_text() for p in source_paths if p.suffix=='.js') + '\n' + SEARCH_JS
    if '</script' in scripts.lower() or '</style' in styles.lower():
        raise ValueError('源样式或脚本含结束标签，请转义后重建')
    subprocess.run(['node', '--check'], input=scripts, text=True, capture_output=True, check=True)
    styles = inline_resources(styles, root)
    converted = inline_resources(converted, root)
    navigation = ''.join(f'<a href="#{html.escape(slug)}">{label}</a> ' for slug,label in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', converted))
    navigation += '<a href="#vi-tokens">完整 Token</a> <a href="#vi-sources">完整源码</a>'
    title = html.escape(metadata['title'])
    document = f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{title}</title><link rel="icon" href="{icon}"><style>{styles}</style></head><body class="vi-guide"><header><img src="{icon}" width="32" height="32" alt="品牌图标"><div><h1>{title}</h1><p>{html.escape(metadata['version'])} · {html.escape(metadata['status'])} · {html.escape(metadata['date'])}</p></div></header><nav class="vi-toc" aria-label="规范目录">{navigation}</nav><label for="vi-guide-search">搜索规范与完整源码</label><input class="vi-guide-search" id="vi-guide-search" type="search"><p id="vi-search-status" role="status"></p><ul id="vi-search-results"></ul><main id="vi-document">{converted}<section id="vi-tokens"><h2>完整 Token 与实际效果</h2>{tokens}</section></main><section id="vi-sources"><h2>完整源文件</h2>{''.join(sources)}</section><script>{scripts}</script></body></html>'''
    inv = Inventory(document)
    if len(inv.ids) != len(set(inv.ids)):
        raise ValueError(f'重复 ID：{sorted({i for i in inv.ids if inv.ids.count(i)>1})}')
    bad = [r for r in inv.resources if not r.startswith(('data:', '#'))]
    if bad:
        raise ValueError(f'离线资源未内嵌：{bad}')
    return document


def main():
    parser = argparse.ArgumentParser(description='生成离线 VI 规范页，或检查现有页面是否与源文件一致。')
    parser.add_argument('directory', type=Path, nargs='?', default=Path(__file__).resolve().parent)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    out = args.directory / 'styleguide.html'
    content = render(args.directory)
    if args.check:
        if not out.exists() or out.read_text() != content:
            raise SystemExit('规范页与源文件不一致，请重新生成')
    else:
        out.write_text(content)
    print(f'{out}\nSHA256 {hashlib.sha256(content.encode()).hexdigest()}\n结构检查通过；仍须完成内容、视觉与真实交互验收。')

if __name__ == '__main__':
    main()
