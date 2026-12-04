INVOICEGUARD - START HERE
=========================

What it does
------------
InvoiceGuard looks at the Tally window on the screen (like a person looking over your shoulder)
and warns you with a big popup when the same sales invoice or purchase memo is entered twice.
It never touches Tally. It only looks.


PART 1 - GET "InvoiceGuard Setup.exe"
=====================================
I could not make the .exe myself because my workspace has no internet. So you make it in 10 minutes,
using a free website (GitHub) that builds it for you. You do NOT install anything.

Do this once:

 1. Unzip "InvoiceGuard-Project.zip" on your computer. You get a folder called InvoiceGuard.
 2. Open https://github.com and click "Sign up". Make a free account (email + password).
 3. Click the "+" at the top right, then "New repository".
      Name: invoiceguard
      Choose "Private"
      Click the green "Create repository" button.
 4. On the next page click the blue words "uploading an existing file".
 5. Open the InvoiceGuard folder on your computer, press Ctrl+A to select EVERYTHING inside,
    and drag it onto the GitHub page. Wait until all files are uploaded.
 6. Scroll down and click the green "Commit changes" button.
 7. CHECK: on the repository page you must see a folder called ".github".
      If you do NOT see it (some browsers skip folders that start with a dot):
        - Click "Add file" > "Create new file".
        - In the name box type exactly:  .github/workflows/build.yml
          (when you type the "/" it makes folders by itself)
        - Open the file BUILD-FILE-FOR-GITHUB.txt from the folder, copy ALL the text, paste it in the big box.
        - Click "Commit changes".
 8. Click the "Actions" tab at the top.
      If it asks "I understand my workflows, go ahead and enable them" click it.
 9. On the left click "Build InvoiceGuard Setup". On the right click "Run workflow" (grey button),
    then the green "Run workflow" button.
10. Wait about 10 minutes. A yellow circle turns into a GREEN TICK when it is ready.
11. Click the finished run. At the bottom, under "Artifacts", click "InvoiceGuard-Setup".
    A zip file downloads. Unzip it. Inside is:  InvoiceGuard Setup.exe   <- this is your installer.

If you see a RED X instead of a green tick: click it, then click the red step, and take a photo or
screenshot of the red text. Send it to me and I will fix it.

(Other way, if you have a Windows 10 or 11 computer: install Node.js 18 "LTS" from nodejs.org,
 then double-click BUILD-ON-WINDOWS.bat in the folder. The Setup.exe appears in a "dist" folder.
 Do NOT do this on Windows 7. Windows 7 cannot build it, but it CAN run it.)


PART 2 - INSTALL ON EACH COMPUTER
=================================
 1. Windows 7 must have Service Pack 1. (Right-click "Computer" > Properties. It must say "Service Pack 1".)
 2. Copy "InvoiceGuard Setup.exe" to the computer (USB stick is fine) and double-click it.
 3. If a blue box says "Windows protected your PC": click "More info", then "Run anyway".
    (This happens because the file is not "signed". It is normal for small private programs.)
 4. Click Next, Install. It makes a Start menu icon and a Desktop icon and starts with Windows.
    If Windows asks about the Firewall, click "Allow".
 5. First time it opens, a setup window asks:
      - YOUR computer (the one for the 3 month trial): choose "Main computer".
      - The other computers: choose "Other computer" and type the Main computer's IP address.
      - Give each computer a short name (Counter, Office, Boss...). This name is shown in the table.

How to find the IP address of the Main computer:
    On the Main computer: click Start, type  cmd  and press Enter. In the black window type  ipconfig
    and press Enter. Look for "IPv4 Address", for example 192.168.1.20.
    Tip: ask whoever looks after your router to give the Main computer a FIXED address, so it never changes.

Keep Tally the way it is. Only two things: keep the Tally window open (not minimised) and keep
its title "Tally.ERP 9".


PART 3 - FIRST DAY CHECK (very important)
=========================================
 I tested all the rules and the screen-reading on pretend Tally screens, but I could not test on your
 real Tally. So on the first day, please check:

 1. Open InvoiceGuard, click the tab "What InvoiceGuard sees" while Tally is open.
    You should see a picture of Tally and, on the right, what it understood
    (screen name, voucher number, party name, items).
 2. Enter one test sales invoice with a PO number. After you finish it, it must appear in the "Entries" tab.
 3. Enter the same customer + same PO again. You should get a RED popup.
 4. If something is wrong or missing, take screenshots of the "What InvoiceGuard sees" tab and send them
    to me. That tab shows exactly what InvoiceGuard read, so I can fix the reading quickly.


WHAT THE COLOURS MEAN
=====================
 RED popup          = same customer and same PO (sales) or same memo item twice (purchase)
 BIG FLASHING RED   = same customer, same PO AND the same item
 GREEN popup        = a question only: "Which item is this memo?"  Pick the item, or press "Later".
 "NOT WATCHING TALLY" red popup = Tally window not found for about 15 seconds. Warnings are OFF until it is back.
 The popups stay on top of Tally and the taskbar button flashes. They do not steal your typing.
 They stay until someone clicks "Checked".

THINGS I DECIDED (tell me if you want them different)
=====================================================
 - A memo that is itself "zeroed" (amount 0 or empty, quantity kept) gives no alert.
 - If a memo's supplier invoice has no matching sales invoice in the list (for example it was entered before
   InvoiceGuard was installed), nothing is compared. The memo is just saved.
 - Entries made before InvoiceGuard was installed are not known to it. The list starts empty.
 - The program reads the screen about every 2 to 4 seconds on an old computer. A warning can take a few seconds.
 - "Delete" in the table works on the Main computer only.
 - Data: C:\Users\<name>\AppData\Roaming\InvoiceGuard\data  (store.json, plus a daily copy in "backups", kept 90 days).
   To move to the boss's computer later: Settings tab > "Export data file", install InvoiceGuard there, then "Import data file".
