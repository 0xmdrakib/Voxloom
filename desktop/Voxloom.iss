[Setup]
AppId={{87E74572-BEF4-4849-9BD8-72E87D15E02A}
AppName=Voxloom
AppVersion={#AppVersion}
AppPublisher=Md. Rakib
DefaultDirName={localappdata}\Programs\Voxloom
DefaultGroupName=Voxloom
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\Voxloom.exe
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0
AppMutex=Local\VoxloomVoiceStudio
OutputBaseFilename=Voxloom-Setup
SetupIconFile=..\design\Voxloom.ico
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#NativeDir}\Voxloom.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#EngineDir}\*"; DestDir: "{app}\engine"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Voxloom"; Filename: "{app}\Voxloom.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\Voxloom"; Filename: "{app}\Voxloom.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Voxloom.exe"; Description: "Launch Voxloom"; Flags: nowait postinstall skipifsilent
