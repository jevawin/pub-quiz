#!/usr/bin/env python3
"""Build subcat-picker.html (999.24 mockup) from a cats JSON dump: [[slug,name,parent_slug,count],...]; argv[2] = distinct published total."""
import json, sys
rows = json.load(open(sys.argv[1]))
rows = [r for r in rows if r[3] >= 10]          # rule: hide < 10
tpl = open(__file__.replace('build-subcat-picker.py', 'subcat-picker.tpl.html')).read()
open(__file__.replace('build-subcat-picker.py', 'subcat-picker.html'), 'w').write(tpl.replace('/*DATA*/[]', json.dumps(rows)).replace('/*TOTAL*/0', sys.argv[2] if len(sys.argv)>2 else '0'))
print(len(rows), 'cats')
