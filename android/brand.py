# Переделывает исходники Moonlight в KoHanPlay Remote. Запускается из папки moonlight-android.
import glob, os, re, sys
from PIL import Image

def sub(path, old, new):
    text = open(path, encoding="utf-8").read()
    if old not in text:
        sys.exit(f"Не найдено в {path}: {old}")
    open(path, "w", encoding="utf-8").write(text.replace(old, new))

g = "app/build.gradle"
sub(g, 'applicationId "com.limelight"\n', 'applicationId "com.kohan.play.remote"\n')
sub(g, 'applicationIdSuffix ".unofficial"', '')
sub(g, 'resValue "string", "app_label", "Moonlight"\n', 'resValue "string", "app_label", "KoHanPlay Remote"\n')

icon = Image.open(sys.argv[1]).convert("RGBA")
for path in glob.glob("app/src/main/res/mipmap-*/ic_launcher.png"):
    icon.resize(Image.open(path).size, Image.LANCZOS).save(path)
os.remove("app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml")

# баннер для Android TV
banner = Image.new("RGBA", (320, 180), icon.getpixel((4, 4)))
banner.paste(icon.resize((180, 180), Image.LANCZOS), (70, 0))
banner.save("app/src/main/res/drawable-xhdpi/atv_banner.png")

# экран «Мой ПК»
import shutil
shutil.copy(os.path.join(os.path.dirname(sys.argv[1]), "RemoteActivity.java"), "app/src/main/java/com/limelight/")
# встроенный Tailscale, собранный из android/tunnel
with open("app/build.gradle", "a") as f:
    f.write("\ndependencies {\n    implementation files('libs/ktunnel.aar')\n}\n")

# сканер QR (ZXing, лицензия Apache-2.0)
with open("app/build.gradle", "a") as f:
    f.write("\ndependencies {\n    implementation 'com.journeyapps:zxing-android-embedded:4.3.0'\n}\n")

# экраны приложения и служба, удерживающая связь в фоне
os.makedirs("app/src/main/assets", exist_ok=True)
shutil.copy(os.path.join(os.path.dirname(sys.argv[1]), "..", "src-tauri", "src", "remote.html"), "app/src/main/assets/")
shutil.copy(os.path.join(os.path.dirname(sys.argv[1]), "KeepService.java"), "app/src/main/java/com/limelight/")
sub("app/src/main/AndroidManifest.xml", "<application", "".join(f'<uses-permission android:name="android.permission.{p}" />\n    ' for p in ("FOREGROUND_SERVICE", "FOREGROUND_SERVICE_CONNECTED_DEVICE", "CHANGE_NETWORK_STATE", "POST_NOTIFICATIONS")) + "<application")
sub("app/src/main/AndroidManifest.xml", "</application>", '<service android:name=".KeepService" android:exported="false" android:foregroundServiceType="connectedDevice" />\n    </application>')

# PIN трансляции сам уходит на ПК
sub("app/src/main/java/com/limelight/PcView.java", "final String pinStr = PairingManager.generatePinString();",
    "final String pinStr = PairingManager.generatePinString();\n                        RemoteActivity.sendPin(pinStr);")

# версия и репозиторий для проверки обновлений
import json
screen = "app/src/main/java/com/limelight/RemoteActivity.java"
# одна версия у лаунчера и приложения
APP_VERSION = json.load(open(os.path.join(os.path.dirname(sys.argv[1]), "..", "src-tauri", "tauri.conf.json"), encoding="utf-8"))["version"]

# камера не обязательна, иначе приложение считается неподходящим для ТВ
sub("app/src/main/AndroidManifest.xml", "<application", '<uses-feature android:name="android.hardware.camera" android:required="false" />\n    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />\n    <application')

# телефон как камера
shutil_path = os.path.join(os.path.dirname(sys.argv[1]), "CameraActivity.java")
with open(shutil_path, encoding="utf-8") as src, open("app/src/main/java/com/limelight/CameraActivity.java", "w", encoding="utf-8") as dst:
    dst.write(src.read())
sub("app/src/main/AndroidManifest.xml", "<application", '<uses-permission android:name="android.permission.CAMERA" />\n    <uses-permission android:name="android.permission.RECORD_AUDIO" />\n    <application')
sub("app/src/main/AndroidManifest.xml", "</application>", '<activity android:name=".CameraActivity" android:screenOrientation="fullSensor" android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize" />\n    </application>')

# один значок: главным становится экран KoHanPlay, трансляция открывается из него
m = "app/src/main/AndroidManifest.xml"
text = open(m, encoding="utf-8").read()
text = re.sub(r'\s*<category android:name="android\.intent\.category\.(LEANBACK_)?LAUNCHER"\s*/>', "", text)
text = text.replace("</application>", """    <activity android:name=".RemoteActivity" android:exported="true" android:launchMode="singleTop" android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden|uiMode" android:enableOnBackInvokedCallback="false" android:theme="@android:style/Theme.Material.NoActionBar">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity>
    </application>""")
open(m, "w", encoding="utf-8").write(text)

# библиотека, которая нужна сканеру QR
with open("app/build.gradle", "a") as f:
    f.write("\ndependencies {\n    implementation 'androidx.core:core:1.13.1'\n}\n")
with open("gradle.properties", "a") as f:
    f.write("\nandroid.useAndroidX=true\n")

# адрес ПК можно передать экрану добавления, чтобы не вводить вручную
sub("app/src/main/java/com/limelight/preferences/AddComputerManually.java", "startAddThread();\n",
    "startAddThread();\n            String host = getIntent().getStringExtra(\"host\");\n            if (host != null) computersToAdd.add(host);\n")

sub(screen, "@VERSION@", APP_VERSION)
sub(screen, "@REPO@", os.environ.get("GITHUB_REPOSITORY", "karpetsandr-crypto/KoHanPlay"))

# цвета KoHanPlay на экранах трансляции
for path in glob.glob("app/src/main/res/values*/styles.xml"):
    text = open(path, encoding="utf-8").read().replace("#212121", "#080818")
    items = '<item name="android:windowBackground">#080818</item>'
    if re.search(r"values-v(2|3)\d", path):
        items += '<item name="android:colorAccent">#B73EFF</item><item name="android:colorPrimary">#1A1545</item><item name="android:colorControlNormal">#B98CFF</item><item name="android:textColorPrimary">#ECE9FF</item>'
    text = re.sub(r'(<style name="AppBaseTheme"[^>]*[^/]>)', r"\1" + items, text)
    open(path, "w", encoding="utf-8").write(text)
