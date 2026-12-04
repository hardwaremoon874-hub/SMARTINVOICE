; Extra steps for the InvoiceGuard setup:
;  - open Windows Firewall for port 4545 (so the other computers can connect to the main one)
;  - start InvoiceGuard automatically when Windows starts (for every user on this PC)
!macro customInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="InvoiceGuard"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="InvoiceGuard" dir=in action=allow protocol=TCP localport=4545 profile=any'
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "InvoiceGuard" '"$INSTDIR\InvoiceGuard.exe" --hidden'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="InvoiceGuard"'
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "InvoiceGuard"
!macroend
