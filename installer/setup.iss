; Optional Inno Setup template to wrap the companion Windows installer in a single Setup.exe
; Build with: iscc installer\setup.iss

#define MyAppName "T3 Code Extensions (Thought Translate)"
#define MyAppVersion "0.4.0-beta.1"
#define MyAppPublisher "earlydreamer"
#define BundleSourceDir "..\dist\t3-thought-translate-installer-win-x64-v0.4.0-beta.1"

[Setup]
AppId={{7B6F5C4E-8F19-4C8B-B19A-3A5F8F4F2101}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\T3 Code Extensions-bundle
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=T3Code-ThoughtTranslate-Setup-v{#MyAppVersion}
Compression=lzma2
SolidCompression=yes
Uninstallable=no

[Files]
Source: "{#BundleSourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Run]
Filename: "{app}\Install.cmd"; Parameters: "--shared --yes"; WorkingDir: "{app}"; Flags: waituntilterminated
