# Hardware matrix — pilot scope

Status: **verification pending.** This matrix records what the code supports. It
is not a claim that any device has been physically verified. Complete the
checklist on the target counter before Gate 2.

## Print widths

| Surface | 58 mm | 80 mm | Notes |
|---|---|---|---|
| Thermal receipt (browser print) | supported | supported | `settings.printer_width` selects the CSS width. |
| Thermal receipt (ESC/POS) | 32 columns | 48 columns | `buildReceiptEscPos` and the server text builder read the setting. |
| Z report (HTML) | supported | supported | `ZReportPrintModal` accepts the setting or an explicit width. |
| Z report (ESC/POS) | supported | supported | `formatZReport(data, 58 | 80)`. |
| A4 invoice / BL / avoir | browser print | browser print | Pure-white print isolation; width setting does not apply. |

## Interfaces in code

| Device class | Interface | Code path | Physical status |
|---|---|---|---|
| USB thermal printer | WebUSB | `src/services/hardware/webusb.ts` | Not verified |
| Bluetooth thermal printer | Web Bluetooth | `src/services/hardware/webbluetooth.ts` | Not verified |
| Android Bluetooth SPP printer | Capacitor native | `src/services/hardware/nativeSpp.ts` | Not verified |
| USB serial cash drawer | Web Serial / native | `src/services/hardware/drawer.ts` | Not verified |
| Barcode scanner (keyboard wedge) | scanner input | `PosApp` scanner buffer | Not verified |
| Camera scanner | `getUserMedia` + decoder | `PosCameraScanner.tsx` | Not verified |
| Cheque/traite printer | A4 browser print | `CheckPrintModal` / `TraitePrintModal` | Not verified |

## Verification checklist

For each device that will be used at the pilot counter:

- [ ] Secure context (HTTPS or localhost) and browser permission granted.
- [ ] Pair/connect, print a receipt and a Z report at 58 mm.
- [ ] Repeat at 80 mm if that paper is used; confirm 48-column alignment.
- [ ] Confirm drawer kick from the checkout path.
- [ ] Confirm scanner adds the exact SKU and Enter does not submit a second line.
- [ ] Confirm camera fallback/manual barcode entry.
- [ ] Confirm A4 invoice/BL/avoir print without app chrome and in pure white.
- [ ] Record make, model, firmware/driver, OS, browser and result.

Do not mark a row verified without the physical test and the recorded device
details. Hardware verification is a Gate 2 criterion, not a legal-compliance
claim.
