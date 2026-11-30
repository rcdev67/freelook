; Installer fuer FreeLook unter Windows (Inno Setup 6).
;
; Wird von tools/package.mjs aufgerufen, das die Version mitgibt:
;   ISCC /DAppVersion=0.3.0 installer\freelook.iss
;
; Installiert fuer den angemeldeten Benutzer und braucht deshalb keine
; Administratorrechte. Konten und Einstellungen liegen nicht im
; Programmordner, sondern unter %APPDATA%\FreeLook; sie bleiben bei einem
; Update und auch beim Entfernen erhalten.
;
; Diese Datei bleibt ohne Umlaute: Inno Setup liest sie sonst je nach
; Kodierung falsch.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6F0C3B5E-2D74-4B0B-9C7B-6B1F5E0A7D31}
AppName=FreeLook
AppVersion={#AppVersion}
AppVerName=FreeLook {#AppVersion}
AppPublisher=FreeLook
AppPublisherURL=https://github.com/rcdev67/freelook
DefaultDirName={autopf}\FreeLook
DefaultGroupName=FreeLook
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
LicenseFile=..\LICENSE
OutputDir=..\release
OutputBaseFilename=FreeLook_Setup_{#AppVersion}
SetupIconFile=..\build\icon.ico
UninstallDisplayIcon={app}\FreeLook.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes

[Languages]
Name: "german"; MessagesFile: "compiler:Languages\German.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\release\FreeLook-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\FreeLook"; Filename: "{app}\FreeLook.exe"; AppUserModelID: "org.freelook.app"
Name: "{autodesktop}\FreeLook"; Filename: "{app}\FreeLook.exe"; Tasks: desktopicon; AppUserModelID: "org.freelook.app"

[Run]
Filename: "{app}\FreeLook.exe"; Description: "{cm:LaunchProgram,FreeLook}"; Flags: nowait postinstall skipifsilent
