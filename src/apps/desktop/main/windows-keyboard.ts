import { execFile } from "node:child_process";
import type { AltGrLetters } from "./shortcuts.js";

/**
 * Ce qu'AltGr tape sur les claviers de cette machine (Windows).
 *
 * Windows ne distingue pas AltGr de Ctrl+Alt : un raccourci global
 * Ctrl+Alt+N avale le « ń » d'un clavier polonais dans toutes les
 * applications, et Ctrl+Alt+O son « ó ». Plutôt que de deviner les
 * dispositions à éviter, on demande à Windows, pour chaque disposition
 * installée, quelles lettres AltGr (avec ou sans Maj) transforment en
 * caractère. `ToUnicodeEx` reçoit l'état « Ctrl et Alt droit enfoncés » ; le
 * drapeau 4 laisse l'état du clavier intact, pour qu'une touche morte ne reste
 * pas en suspens dans la session.
 *
 * Un caractère de contrôle n'est pas un caractère tapé : une disposition sans
 * AltGr peut rendre Ctrl+lettre sous cette forme, et ce n'est pas un conflit.
 */
export const ALTGR_LETTERS_SCRIPT = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class RequigamiKeyboardLayouts {
    [DllImport("user32.dll")]
    public static extern int GetKeyboardLayoutList(int nBuff, IntPtr[] lpList);

    [DllImport("user32.dll")]
    public static extern uint MapVirtualKeyEx(uint uCode, uint uMapType, IntPtr dwhkl);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int ToUnicodeEx(uint wVirtKey, uint wScanCode, byte[] lpKeyState, StringBuilder pwszBuff, int cchBuff, uint wFlags, IntPtr dwhkl);
}
'@

$count = [RequigamiKeyboardLayouts]::GetKeyboardLayoutList(0, $null)
$layouts = New-Object IntPtr[] $count
[void][RequigamiKeyboardLayouts]::GetKeyboardLayoutList($count, $layouts)
$plain = New-Object System.Collections.Generic.HashSet[string]
$shift = New-Object System.Collections.Generic.HashSet[string]
foreach ($layout in $layouts) {
    foreach ($vk in 0x41..0x5A) {
        foreach ($withShift in @($false, $true)) {
            $state = New-Object byte[] 256
            $state[0x11] = 0x80
            $state[0xA2] = 0x80
            $state[0x12] = 0x80
            $state[0xA5] = 0x80
            if ($withShift) {
                $state[0x10] = 0x80
                $state[0xA0] = 0x80
            }
            $scan = [RequigamiKeyboardLayouts]::MapVirtualKeyEx([uint32]$vk, 0, $layout)
            $buffer = New-Object System.Text.StringBuilder 8
            $typed = [RequigamiKeyboardLayouts]::ToUnicodeEx([uint32]$vk, $scan, $state, $buffer, 8, 4, $layout)
            $printable = $typed -lt 0 -or ($typed -gt 0 -and [int][char]$buffer.ToString()[0] -ge 0x20)
            if ($printable) {
                if ($withShift) { [void]$shift.Add([string][char]$vk) } else { [void]$plain.Add([string][char]$vk) }
            }
        }
    }
}
[pscustomobject]@{
    plain = [string[]]@($plain)
    shift = [string[]]@($shift)
} | ConvertTo-Json -Compress
`;

export type PowershellRunner = (script: string, timeoutMs: number) => Promise<string>;

/**
 * Un PowerShell pour cette seule question, posée une fois par lancement. Le
 * reste passe par celui qui reste ouvert (windows-helper.ts).
 */
export function createPowershellRunner(exec: typeof execFile = execFile): PowershellRunner {
  return (script, timeoutMs) =>
    new Promise((resolve, reject) => {
      exec(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-Command", script],
        { timeout: timeoutMs, windowsHide: true },
        (error, stdout, stderr) => {
          if (error) {
            reject(new Error(stderr.trim() || error.message));
            return;
          }
          resolve(stdout.trim());
        },
      );
    });
}

/** Aucune lettre connue : les raccourcis par défaut restent tels quels. */
export const NO_ALTGR_LETTERS: AltGrLetters = { plain: new Set(), shift: new Set() };

/**
 * Lit la réponse du script, sans lui faire confiance.
 *
 * `ConvertTo-Json` de Windows PowerShell rend un tableau d'un seul élément
 * comme une simple chaîne : les deux formes sont acceptées. Tout ce qui
 * n'est pas une lettre A-Z est ignoré.
 */
export function parseAltGrLetters(output: string): AltGrLetters {
  const parsed: unknown = JSON.parse(output);
  if (typeof parsed !== "object" || parsed === null) return NO_ALTGR_LETTERS;
  const record = parsed as Record<string, unknown>;
  return { plain: letters(record.plain), shift: letters(record.shift) };
}

function letters(value: unknown): ReadonlySet<string> {
  const list = Array.isArray(value) ? value : [value];
  return new Set(
    list.filter((item): item is string => typeof item === "string" && /^[A-Z]$/.test(item)),
  );
}

/**
 * Les lettres qu'AltGr tape ici, ou aucune si Windows ne répond pas.
 *
 * Un échec — PowerShell bloqué, délai dépassé — laisse les raccourcis par
 * défaut en place : c'est le comportement d'avant, pas une panne de plus.
 *
 * Le délai est long parce que la question se pose à l'ouverture de session, quand
 * PowerShell peut mettre plus de cinq secondes à démarrer. Abandonner trop tôt
 * laisserait un raccourci avaler une lettre jusqu'au lancement suivant.
 */
export async function readAltGrLetters(
  run: PowershellRunner,
  timeoutMs = 20_000,
): Promise<AltGrLetters> {
  try {
    return parseAltGrLetters(await run(ALTGR_LETTERS_SCRIPT, timeoutMs));
  } catch {
    return NO_ALTGR_LETTERS;
  }
}
