import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
configuration = ROOT / 'runtime.local.json'
settings = json.loads(configuration.read_text(encoding='utf-8')) if configuration.exists() else {}


def _resolve(value):
    path = Path(value)
    return path if path.is_absolute() else (ROOT / path).resolve()


# 优先级：环境变量 > runtime.local.json > 仓库内 .local > 旧版仓库外同级目录。
if os.getenv('CAMPUS_LOCAL_DIR'):
    LOCAL = _resolve(os.environ['CAMPUS_LOCAL_DIR'])
elif settings.get('local_dir'):
    LOCAL = _resolve(settings['local_dir'])
elif (ROOT / '.local').is_dir():
    LOCAL = ROOT / '.local'
elif (ROOT.parent / 'szu-campus-webgis-local').is_dir():
    LOCAL = ROOT.parent / 'szu-campus-webgis-local'
else:
    LOCAL = ROOT / '.local'
