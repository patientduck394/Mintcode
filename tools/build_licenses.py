#!/usr/bin/env python3
"""Builds public/licenses.json (the license templates) from SPDX's license texts.
Usage: python3 tools/build_licenses.py <folder with MIT.txt, Apache-2.0.txt, ...> public/licenses.json
Get the texts from https://github.com/spdx/license-list-data/tree/main/text"""
import json, sys, os
src, out = sys.argv[1], sys.argv[2]
rd = lambda n: open(os.path.join(src, n + '.txt'), encoding='utf-8').read().strip() + '\n'
L = []
def add(id, name, kind, summary, text, sig, fill=(), file='LICENSE'):
    L.append({'id': id, 'name': name, 'kind': kind, 'summary': summary, 'text': text, 'sig': sig, 'fill': list(fill), 'file': file})

mit, uni, cc0 = rd('MIT'), rd('Unlicense'), rd('CC0-1.0')
triple = ('This project is free to use under ANY ONE of these three licenses. Pick whichever you like!\n\n  1. The MIT License\n  2. The Unlicense\n  3. CC0 1.0 Universal (public domain dedication)\n\n'
          + '=' * 69 + '\n1. The MIT License\n' + '=' * 69 + '\n\n' + mit + '\n' + '=' * 69 + '\n2. The Unlicense\n' + '=' * 69 + '\n\n' + uni + '\n' + '=' * 69 + '\n3. CC0 1.0 Universal\n' + '=' * 69 + '\n\n' + cc0)
add('MIT-Unlicense-CC0', 'MIT, Unlicense or CC0 (your choice)', 'Public domain', 'Anyone may use the code under whichever of the three they like. The most relaxed pick of all!', triple, r'free to use under any one of these three licenses', ['year', 'holder'])
add('MIT', 'MIT License', 'Permissive', 'Do almost anything with it, as long as the license text stays with the code.', mit, r'permission is hereby granted, free of charge, to any person obtaining a copy', ['year', 'holder'])
add('Apache-2.0', 'Apache License 2.0', 'Permissive', 'Like MIT, plus an explicit patent grant and a note about changes.', rd('Apache-2.0'), r'apache license\s+version 2\.0')
add('BSD-2-Clause', 'BSD 2-Clause License', 'Permissive', 'Short and permissive: keep the notice, and do not blame the authors.', rd('BSD-2-Clause'), r'redistributions in binary form must reproduce', ['year', 'holder'])
add('BSD-3-Clause', 'BSD 3-Clause License', 'Permissive', 'Like BSD 2-Clause, and nobody may use your name to promote what they make.', rd('BSD-3-Clause'), r'neither the name of', ['year', 'holder'])
add('ISC', 'ISC License', 'Permissive', 'Works like MIT in fewer words.', rd('ISC'), r'with or without fee is hereby granted, provided that the above copyright notice', ['year', 'holder'])
add('0BSD', 'BSD Zero Clause License', 'Public domain', 'Do anything, with no conditions at all.', rd('0BSD'), r'with or without fee is hereby granted\.', ['year', 'holder'])
add('Zlib', 'zlib License', 'Permissive', 'Free for any use, but you may not claim you wrote it, and changed copies must say so.', rd('Zlib'), r"this software is provided 'as-is'")
add('BSL-1.0', 'Boost Software License 1.0', 'Permissive', 'Permissive, and the notice is only needed with source code, not in programs.', rd('BSL-1.0'), r'boost software license')
add('Unlicense', 'The Unlicense', 'Public domain', 'Gives the code to the public domain. No conditions!', uni, r'this is free and unencumbered software released into the public domain')
add('CC0-1.0', 'CC0 1.0 Universal', 'Public domain', 'A public domain dedication that also works where giving up copyright is not allowed.', cc0, r'cc0 1\.0 universal')
add('MPL-2.0', 'Mozilla Public License 2.0', 'Weak copyleft', 'Changes to the licensed files must stay open, but you can mix them with your own closed files.', rd('MPL-2.0'), r'mozilla public license version 2\.0')
add('LGPL-3.0', 'GNU Lesser General Public License v3.0', 'Weak copyleft', 'Libraries: changes to the library stay open, but programs that use it can be closed.', rd('LGPL-3.0-only'), r'gnu lesser general public license')
add('GPL-3.0', 'GNU General Public License v3.0', 'Strong copyleft', 'Anything built from it must be shared under the same license.', rd('GPL-3.0-only'), r'gnu general public license\s+version 3')
add('AGPL-3.0', 'GNU Affero General Public License v3.0', 'Strong copyleft', 'Like the GPL, and it also covers programs people use over the internet.', rd('AGPL-3.0-only'), r'gnu affero general public license')
add('All-rights-reserved', 'All rights reserved', 'Other', 'Nobody may use, copy or change the code without asking you first.', 'Copyright (c) <year> <holder>. All rights reserved.\n\nNo part of this software may be used, copied, modified, merged, published, distributed, sublicensed or sold without the written permission of the copyright holder.\n', r'all rights reserved', ['year', 'holder'])
ORDER = ['Public domain', 'Permissive', 'Weak copyleft', 'Strong copyleft', 'Other']
L.sort(key=lambda l: ORDER.index(l['kind']))  # same kinds sit together (the sort keeps the order inside a kind)
json.dump(L, open(out, 'w'), separators=(',', ':'))
print(len(L), 'licenses,', os.path.getsize(out) // 1024, 'KB')
