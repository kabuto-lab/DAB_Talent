set -eu
python3 mac/pack.py
fw=/Library/Developer/CommandLineTools/Library/Frameworks
app='outputs/DAB Talent.app'
exe="$app/Contents/MacOS/DABTalent"
clang -fobjc-arc -O2 -I"$fw/Python3.framework/Versions/Current/Headers" -F"$fw" -framework Cocoa -framework Python3 -Wl,-rpath,"$fw" mac/Talent.m -o "$exe"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"
"$exe" --self-test
echo verified
