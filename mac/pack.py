from pathlib import Path
import plistlib, runpy
root=Path(__file__).resolve().parent.parent
app=root/'outputs/DAB Talent.app/Contents'
for folder in ('MacOS','Resources'):(app/folder).mkdir(parents=True,exist_ok=True)
code=(root/'workflow.py').read_bytes()
version=runpy.run_path(str(root/'workflow.py'))['VERSION']
(app/'Resources/workflow.py').write_bytes(code)
for asset in ('review.py','chatgpt.mjs'):
    (app/'Resources'/asset).write_bytes((root/asset).read_bytes())
(app/'Info.plist').write_bytes(plistlib.dumps(dict(CFBundleName='DAB Talent',CFBundleExecutable='DABTalent',CFBundleIdentifier='local.dabtalent.mac.pair',CFBundleVersion='19',CFBundleShortVersionString=version,CFBundlePackageType='APPL',CFBundleDevelopmentRegion='ru',NSHighResolutionCapable=True,LSMultipleInstancesProhibited=True,NSPrincipalClass='NSApplication')))
