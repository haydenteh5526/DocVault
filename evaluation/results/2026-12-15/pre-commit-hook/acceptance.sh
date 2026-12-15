#!/bin/bash
# Repeats the pre-commit hook acceptance run on a throwaway branch, then deletes it.
# From the repository root, with no uncommitted changes to tracked files and frontend packages installed:
#   bash evaluation/results/2026-12-15/pre-commit-hook/acceptance.sh > transcript.txt
set -u
git diff --quiet HEAD || { echo "commit or undo your changes first"; exit 1; }
home=$(git branch --show-current)
check=$(git config docvault.watermarkCheck)
fixtures=$(dirname "$check")/../../tests/fixtures
tmp=tmp/pre-commit-acceptance
finish() { git config docvault.watermarkCheck "$check"; git reset -q --hard; git switch -q "$home"; git branch -q -D $tmp; }
trap finish EXIT
git switch -q -c $tmp
echo "Commit $(git rev-parse HEAD)"
failed=0

try() { # expected result, then a label; commits whatever is staged
  local before start ms got
  before=$(git rev-parse HEAD)
  start=$(date +%s%N)
  out=$(git commit -m acceptance 2>&1); code=$?
  ms=$((($(date +%s%N) - start) / 1000000))
  if [ "$(git rev-parse HEAD)" = "$before" ]; then got=refused; else got=committed; fi
  [ $got = "$1" ] || failed=1
  printf '\n=== %s: expected %s, %s (exit %s, %s ms)\n%s\n' "$2" "$1" "$got" $code $ms "$out"
  git reset -q --hard
}

printf 'A planted\xe2\x80\x8b character.\n' > specs/planted.md; git add specs/planted.md
try refused "A1 zero-width character in .md"
cp "$fixtures/sample_ai.md" specs/planted.md; git add specs/planted.md
try refused "A2 AI metadata sample"
cp "$fixtures/sample_meta.svg" specs/planted.svg; git add specs/planted.svg
try refused "A3 C2PA sample"
echo 'A clean file.' > specs/clean.md; git add specs/clean.md
try committed "A4 clean .md"
echo "export const planted: number = 'text' as any" >> frontend/src/App.tsx
echo "const broken: number = 'text'" >> frontend/src/App.tsx; git add frontend/src/App.tsx
try refused "A5 .tsx that fails tsc and lint"
echo '// passing change' >> frontend/src/App.tsx; git add frontend/src/App.tsx
try committed "A6 .tsx that passes"
echo 'import os' >> backend/app/main.py; git add backend/app/main.py
try refused "A7 .py that fails Ruff"
echo '# passing change' >> backend/app/main.py; git add backend/app/main.py
try committed "A8 .py that passes"
git rm -q frontend/src/lib/utils.ts
try refused "A9 deletion of an imported .ts"
git config --unset docvault.watermarkCheck
printf 'Planted again\xe2\x80\x8b.\n' > specs/unchecked.md; git add specs/unchecked.md
try committed "A10 inspector not configured"
git config docvault.watermarkCheck "$(dirname "$check")"
printf 'Planted again\xe2\x80\x8b.\n' > specs/unchecked2.md; git add specs/unchecked2.md
try committed "A11 inspector path is a directory"
git config docvault.watermarkCheck "$check"
link=$(printf 'README.md' | git hash-object -w --stdin)
git update-index --add --cacheinfo "120000,$link,specs/link.md"; git commit -q --no-verify -m link
file=$(printf 'Planted\xe2\x80\x8b.\n' | git hash-object -w --stdin)
git update-index --cacheinfo "100644,$file,specs/link.md"
try refused "A12 symlink replaced by a .md with a zero-width character"

printf '\n=== Timings, one changed file per commit\n'
for n in cold warm1 warm2 warm3; do
  for file in frontend/src/App.tsx backend/app/main.py evaluation/README.md; do
    [ $n = cold ] && rm -rf frontend/node_modules/.tmp backend/.ruff_cache
    case $file in *.tsx) line="// $n" ;; *.py) line="# $n" ;; *) line="Timing $n." ;; esac
    echo "$line" >> $file; git add $file 2> /dev/null
    start=$(date +%s%N); git commit -q -m timing > /dev/null 2>&1; code=$?
    echo "$n $file exit $code $((($(date +%s%N) - start) / 1000000)) ms"
    [ $code = 0 ] || failed=1
  done
done
[ $failed = 0 ] && printf '\nALL AS EXPECTED\n' || printf '\nMISMATCH\n'
