import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
from pathlib import Path
from base64 import b64encode
mark = 'M2 10H16Q26 10 31 20L35 28L39 26L43 31L38 35L41 38L46 34L50 37L46 41L49 43L54 40Q63 41 63 50H8L10 35Q6 34 4 29H19Q6 27 3 20H21Q7 18 2 10ZM16 36L15 44H29L25 36ZM34 39L31 44H40ZM7 53H63Q62 59 54 59H37L29 57L23 59H10Q6 59 7 53Z'
word='M0 6H31V12H19V43H12V12H0Z M29 23C30 12 53 11 53 25V43H47V40C42 46 28 45 28 35C28 26 39 27 46.5 26V25C46.5 19 36 19 35 24ZM46.5 31C40 31 34.5 31 34.5 35C34.5 41 46.5 39 46.5 32Z M60 4H67V43H60Z M73 23C74 12 97 11 97 25V43H91V40C86 46 72 45 72 35C72 26 83 27 90.5 26V25C90.5 19 80 19 79 24ZM90.5 31C84 31 78.5 31 78.5 35C78.5 41 90.5 39 90.5 32Z M104 16H110.5V21Q113 14 122 16V23Q111 21 111 31V43H104Z M127 16H134V43H127Z M126.5 8A4 4 0 1 0 134.5 8A4 4 0 1 0 126.5 8Z M140 23C141 12 164 11 164 25V43H158V40C153 46 139 45 139 35C139 26 150 27 157.5 26V25C157.5 19 147 19 146 24ZM157.5 31C151 31 145.5 31 145.5 35C145.5 41 157.5 39 157.5 32Z'
teal='#006C60'
def svg(body,w=64,h=64):
 return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>'
for f,c,path in [('logo',teal,mark),('badge','#ffffff',mark)]:
 Path('..',f+'.svg').write_text(svg(f'<path fill="{c}" fill-rule="evenodd" d="{path}"/>'))
Path('../icon-maskable.svg').write_text(svg(f'<rect width="512" height="512" fill="{teal}"/><path transform="translate(104 104) scale(4.75)" fill="#edfff7" fill-rule="evenodd" d="{mark}"/>',512,512))
Path('../logo-wordmark.svg').write_text(svg(f'<path fill="{teal}" fill-rule="evenodd" d="{mark}"/><path fill="#142c2a" fill-rule="evenodd" transform="translate(72 7)" d="{word}"/>',240))
css=Path('style.css').read_text().replace('FONTDATA',b64encode(Path('inter.woff2').read_bytes()).decode())
js=Path('app.js').read_text().replace('MAINMARK',mark).replace('PORTRAIT',b64encode(Path('../agent-hermes.svg').read_bytes()).decode()).replace('WORD',word)
Path('../html').mkdir(exist_ok=True)
for name in 'agent-avatars logo-sheet phone-inbox phone-inbox-dark phone-conversation phone-conversation-dark phone-approval phone-search phone-working-done phone-notification desktop-inbox desktop-inbox-dark'.split():
 Path('../html/'+name+'.html').write_text(f'<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>Talaria | {name}</title><style>{css}</style><body class="{"dark" if "dark" in name else ""}"><main></main><script>const page="{name}";{js}</script></body></html>')
