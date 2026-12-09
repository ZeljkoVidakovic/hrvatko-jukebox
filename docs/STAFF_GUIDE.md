# Staff guide

Hrvatko Jukebox can run a night as a jukebox, a bar tab, or both. Cash and tabs are a record for the people working the room. They are not a fiscal cash register. Print or copy the totals into the certified POS you already use. Every bill on screen says: Not a fiscal receipt — Ovo nije fiskalni račun.

## English

1. On the host computer, open the app and create the owner password. There is no default password.
2. Sign in at `/staff` with the owner id from the staff list, or keep using the admin password on the jukebox screen. The owner password and the admin password are the same secret.
3. Add waiters with a 4–8 digit PIN. Repeated digits and straight sequences are rejected.
4. Start an event. Until you do, the boot party follows the live settings. After you start, limits, token price, and join approval stay as they were at the start.
5. Guests join with the link. If approval is on, they wait. Approve them from Staff → Approvals.
6. Song tokens: set a price, let a guest request, then mark the request paid with cash, on their tab, or as an IOU. A token is spent only after the free queue slots are full.
7. Menu and tables are optional. Orders store the price from the menu at the moment they are placed.
8. Close the event when the room is done. Open tabs can block the close until you settle them or force-close, which writes the remainder off. A backup file is written next to the database.
9. The report’s charges minus payments equals what is still owed. Waiters should only be shown their own cash. Give the numbers to the fiscal POS. Do not hand the PDF to a guest as a receipt.

## Who does what

The admin, on the host PC, runs the first-time setup: venue name, admin password, and the music folder. Settings then holds more folders, the uploads folder, the port, HTTPS, currency, guest permissions, and backup or reset. A change to the port or HTTPS asks for a restart. The floor plan has Indoor and Outdoor. Tables drawn there are the tables guests join. Staff → Floor shows whether a table is free, occupied, or has an open order. Guests sign up with a username and a 6-digit PIN. Forgot PIN is an admin reset. Waiters sign in at `/staff` with their name and PIN and work orders, the floor, and the inbox. Songs are only the files in the library folders and the files guests upload. `/tv?screen=queue|menu|sponsors|mixed` is the bar television.

## Hrvatski

1. Na računalu domaćina otvori aplikaciju i postavi lozinku vlasnika. Nema zadane lozinke.
2. Prijavi se na `/staff` s id-em vlasnika ili i dalje koristi administratorsku lozinku na ekranu jukeboxa. To je ista tajna.
3. Konobarima dodaj PIN od 4 do 8 znamenki. Ponavljanja i nizovi poput 1234 se odbijaju.
4. Započni događaj. Do tada vrijede žive postavke. Nakon početka limit, cijena žetona i odobrenje ulaza ostaju kakvi su bili na početku.
5. Gosti ulaze poveznicom. Ako je odobrenje uključeno, čekaju. Pusti ih u Osoblje → Odobrenja.
6. Žetoni za pjesme: postavi cijenu, gost zatraži, ti označiš uplatu gotovinom, na račun ili kao dug. Žeton se troši tek kad su slobodna mjesta u redu puna.
7. Jelovnik i stolovi nisu obavezni. Narudžba pamti cijenu s jelovnika u trenutku slanja.
8. Zatvori događaj kad je kraj. Otvoreni računi mogu zaustaviti zatvaranje dok ih ne podmiriš ili prisilno zatvoriš, što ostatak otpisuje. Uz bazu se sprema kopija.
9. Zaduženja minus uplate u izvještaju jesu ono što je još otvoreno. Konobar vidi samo svoju gotovinu. Brojeve prepiši u fiskalnu blagajnu. PDF nije račun za gosta.

Admin na računalu domaćina prvi put upisuje ime lokala, lozinku i mapu glazbe. Postavke drže još mapa, prijenose, port, HTTPS, valutu i dopuštenja gostiju. Port i HTTPS traže ponovno pokretanje. Tlocrt ima Unutra i Vani. Stolovi s tlocrta su stolovi za narudžbe. Gost se prijavi korisničkim imenom i PIN-om od 6 znamenki. Zaboravljen PIN resetira admin. Konobar radi na `/staff`. Pjesme dolaze samo iz mapa knjižnice i iz datoteka koje gost prenese. Televizor je `/tv?screen=queue|menu|sponsors|mixed`.
