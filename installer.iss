[Setup]
AppName=Lab RMM Server
AppVersion=1.0
DefaultDirName={pf}\Lab RMM Server
DefaultGroupName=Lab RMM Server
UninstallDisplayIcon={app}\lab-rmm-server.exe
Compression=lzma2
SolidCompression=yes
OutputDir=dist
OutputBaseFilename=LabRMM_Setup
PrivilegesRequired=admin

[Files]
Source: "dist\lab-rmm-server.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "nssm.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Start Lab RMM Server"; Filename: "{app}\nssm.exe"; Parameters: "start LabRMMService"; IconFilename: "cmd.exe"
Name: "{group}\Stop Lab RMM Server"; Filename: "{app}\nssm.exe"; Parameters: "stop LabRMMService"; IconFilename: "cmd.exe"
Name: "{group}\Open Dashboard"; Filename: "http://localhost:{code:GetPort}"; IconFilename: "iexplore.exe"

[Code]
var
  ConfigPage: TInputQueryWizardPage;
  CreditText: TNewStaticText;

procedure InitializeWizard;
begin
  CreditText := TNewStaticText.Create(WizardForm);
  CreditText.Parent := WizardForm;
  CreditText.Left := 10;
  CreditText.Top := WizardForm.ClientHeight - CreditText.Height - 10;
  CreditText.Caption := 'Developed and Maintained by FJ';
  CreditText.Font.Size := 8;
  CreditText.Font.Color := clGrayText;
  CreditText.Anchors := [akLeft, akBottom];

  ConfigPage := CreateInputQueryPage(wpSelectDir,
    'Server Configuration', 'Specify the binding IP and Port.',
    'Please enter the IP address this server should listen on, and the Port.');
  
  ConfigPage.Add('Host IP Address (e.g., 10.100.1.24 or 0.0.0.0):', False);
  ConfigPage.Add('Port (e.g., 3000):', False);
  
  ConfigPage.Values[0] := '0.0.0.0';
  ConfigPage.Values[1] := '3000';
end;

function GetPort(Param: String): String;
begin
  Result := ConfigPage.Values[1];
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  // Attempt to stop the service if it exists, unlocking the .exe for replacement
  if FileExists(ExpandConstant('{app}\nssm.exe')) then
  begin
    Exec(ExpandConstant('{app}\nssm.exe'), 'stop LabRMMService', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  EnvContent: String;
  ResultCode: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    EnvContent := 'PORT=' + ConfigPage.Values[1] + #13#10 + 
                  'HOST_IP=' + ConfigPage.Values[0] + #13#10 +
                  'DATA_DIR=' + ExpandConstant('{app}\data');
    SaveStringToFile(ExpandConstant('{app}\.env'), EnvContent, False);
    
    // Register the Windows Service using NSSM
    Exec(ExpandConstant('{app}\nssm.exe'), ExpandConstant('install LabRMMService "{app}\lab-rmm-server.exe"'), '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec(ExpandConstant('{app}\nssm.exe'), ExpandConstant('set LabRMMService AppDirectory "{app}"'), '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec(ExpandConstant('{app}\nssm.exe'), 'start LabRMMService', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    // Stop and remove the service before uninstalling files
    Exec(ExpandConstant('{app}\nssm.exe'), 'stop LabRMMService', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec(ExpandConstant('{app}\nssm.exe'), 'remove LabRMMService confirm', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;
