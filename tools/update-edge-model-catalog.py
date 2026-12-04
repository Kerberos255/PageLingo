#!/usr/bin/env python3
"""Rebuild Edge pins from official MPL-2.0 Mozilla model exports. Run at repo root."""
import concurrent.futures as cx
import gzip
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path
base='https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/'
source=open('src/providers/bergamot/model-catalog.generated.ts').read()
with urllib.request.urlopen(base+'db/models.json', timeout=30) as response:
 registry=json.load(response)
entries={v['files']['model'].get('uncompressedHash'):v for vals in registry['models'].values() for v in vals if v.get('files',{}).get('model') and v.get('releaseStatus') in ('Release','Release Desktop')}
keymap={'lex':'lexicalShortlist','srcvocab':'srcVocab','trgvocab':'trgVocab','model':'model','vocab':'vocab'}
pairreg=re.compile(r'  \{\n    key: "([^"]+)"(.*?)\n  \},',re.S)
assetreg=re.compile(r'\{ type: "(\w+)", url: "([^"]+)", bytes: (\d+), sha256: "([0-9a-f]{64})", alignment: (\d+), compression: "zstd" \}')
rows=[]
for match in pairreg.finditer(source):
 key=match[1]; block=match[2]; orig=assetreg.findall(block)
 assert orig and orig[0][0]=='model', key
 entry=entries[orig[0][3]]
 for t,u,b,h,a in orig:
  fn=entry['files'][keymap[t]]['path']
  assert re.fullmatch(r'models/[A-Za-z0-9._/-]+\.gz',fn) and '..' not in fn,fn
  rows.append((key,t,fn,int(b),h))
def verify(row):
 k,t,fn,b,h=row
 if t=='model':
  pr=entries[h]['files']['model']
  assert pr['uncompressedSize']==b
  return k,t,fn,b,h
 digest=hashlib.sha256()
 sz=0
 with urllib.request.urlopen(base+fn, timeout=45) as response, gzip.GzipFile(fileobj=response) as z:
  while chunk:=z.read(128*1024):
   sz+=len(chunk)
   assert sz <= 32*1024**2
   digest.update(chunk)
 dh=digest.hexdigest()
 if t!='lex': assert dh==h and sz==b,(k,t,b,sz,h,dh)
 return k,t,fn,sz,dh
with cx.ThreadPoolExecutor(max_workers=8) as pool:
 out=list(pool.map(verify,rows))
print('verified',len(out),'assets records',len(set(r[0] for r in out)),file=sys.stderr)
s=source
rows={(k,t):(fn,b,h) for k,t,fn,b,h in out}
date=re.search(r'MODEL_CATALOG_GENERATED_AT = "(.*?)"',s)[1]
base='https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/'
out=['// Mozilla public model exports (MPL-2.0). See THIRD_PARTY_NOTICES.md.', '// The model checkpoint hashes match the Firefox catalog. Lexical shortlist', '// hashes are pinned to the published export for each matching checkpoint.', f'export const MODEL_CATALOG_GENERATED_AT = "{date}" as const;', f'const origin = "{base}";', 'export const MODEL_CATALOG = [']
for m in re.finditer(r'  \{\n    key: "([^"]+)"(.*?)\n  \},',s,re.S):
 key=m[1]; b=m[2]
 x=re.findall(r'type: "(\w+)", url: "[^"]+", bytes: (\d+), sha256: "([0-9a-f]{64})", alignment: (\d+), compression: "zstd"',b)
 assert x
 lines=['  {',f'    key: "{key}"'+b.split('    installedBytes:')[0].rstrip()]
 lines.append('    installedBytes: '+str(sum(rows[(key,t)][1] for t,*_ in x))+',')
 lines.append('    assets: [')
 for t,bo,ho,a in x:
  fn,sz,h=rows[(key,t)]
  lines.append(f'      {{type:"{t}", url:origin + "{fn}", bytes:{sz}, sha256:"{h}", alignment:{a}, compression:"gzip"}},')
 lines.extend(['    ],','  },']);out.extend(lines)
out.append('] as const;')
Path('src/providers/bergamot/model-catalog.edge.ts').write_text('\n'.join(out)+'\n')
