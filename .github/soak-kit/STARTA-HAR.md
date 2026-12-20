# Långtest av Harness och CrabOS för Windows x64

Det här är ett fristående testpaket. Det ger inga AI-kostnader och behöver varken Git, Rust, Node, Docker eller WSL. Du behöver Python 3.11 eller senare för Windows. Kontrollera ZIP-filens SHA-256 mot det separata värdet innan du packar upp. Testbygget saknar Authenticode-signatur.

Öppna PowerShell i den uppackade mappen. Gör först ett kort prov.

```powershell
python langtest.py --log kort.jsonl
python field.py soak kort.jsonl
```

Ett lyckat kort prov ger status `short` och returkod 2 från läsaren. För långprovet ska datorn vara vaken och ansluten till ström i tre dygn. Använd ett nytt loggnamn och håll fönstret öppet. Testet ändrar inga inställningar för vila eller ström.

```powershell
python langtest.py --hours 72 --log tre-dygn.jsonl
```

Följ läget från ett annat fönster i samma mapp eller kontrollera resultatet efteråt.

```powershell
python field.py soak tre-dygn.jsonl
```

Status `unfinished` och returkod 2 betyder att slutraden saknas. Läsaren kräver minst 72 timmar och godkända tidsintervall för `sustained` med returkod 0. Vid fel ger läsaren returkod 1. Ett avbrutet test kan inte återupptas. Använd Ctrl+C för att stoppa, helst under tvåminuterspausen. Spara hela loggen även vid fel och välj ett nytt namn för nästa försök.

## Vad som mäts

Två riktiga Harness-klienter använder en lokal skriptad ACP-agent. Två Harness-tester kör samtidigt korta skalkommandon och provar avbrott. Varje omgång kontrollerar att köerna är tömda i en tillfällig, separat mapp. Omgångarna har 120 sekunders paus. En omgång får ta högst 90 sekunder. Ett längre avbrott, till exempel datorns viloläge, kan göra provet ogiltigt.

Loggen innehåller systemversion, kontrollsummor, kodversioner, tidpunkter och utfall. Inga mätvärden skickas iväg. Testet mäter återkommande start, kommunikation, avbrott och städning. Det simulerar inte en hel arbetsdag med konstant belastning eller en inloggad modellleverantör. Det öppnar inget skrivbordsfönster.

## Ursprung

- [Harness 7335b9a](https://github.com/sockulags/agent-os-harness/commit/7335b9ac14ad922ceb45f78851307f13977d6b40). Enda ändringen i Rust-testkoden gör att klienten hittar testagenten bredvid den egna programfilen.
- [CrabOS 1.1.1](https://github.com/sockulags/crabos/releases/tag/v1.1.1). Testet använder utgåvans crab.exe, soak.py och field.py. Bara funktionen som kör en omgång används från soak.py. Startaren langtest.py använder färdiga testprogram och skriver en logg som field.py kan läsa.
- Se build.json för exakta revisioner och filernas kontrollsummor. Paketet är avsett för lokal provning. Det ersätter ingen installerad version av Harness eller CrabOS.
