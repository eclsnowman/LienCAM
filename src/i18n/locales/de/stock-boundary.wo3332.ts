// WO-3332: Pocket / Adaptive with the Stock boundary - two short lines per refusal.
// Machine-translated against the English catalogue; linguistic review remains owed.
import type { Translation } from '../../index'

const words: Translation<'stock-boundary.wo3332'> = {
  noPart: "Im Rohteil '{{stock}}' liegt kein Bauteil.\nOrdnen Sie diesem Rohteil ein Bauteil zu, oder setzen Sie die Begrenzung auf Gewählte Geometrie.",
  partFillsStock: "Nichts zu räumen: Das Bauteil füllt das Rohteil bis zum Bearbeitungsende.\nUm in das Bauteil zu schneiden, setzen Sie die Begrenzung auf Gewählte Geometrie und wählen Sie eine Kontur.",
  bottomAtTop: "Nichts zu räumen: Das Bearbeitungsende (Z {{z}}) liegt an der Oberseite des Rohteils (Z {{top}}).\nSetzen Sie das Bearbeitungsende tiefer, oder stellen Sie es auf Smart zurück.",
  floorStockAtTop: "Nichts zu räumen: Bearbeitungsende plus Aufmaß Boden reicht bis zur Oberseite des Rohteils (Z {{top}}).\nSetzen Sie das Bearbeitungsende tiefer, oder lassen Sie weniger Aufmaß am Boden.",
  bottomBelowStock: "Das Bearbeitungsende (Z {{z}}) liegt unter der Unterseite des Rohteils (Z {{bottom}}).\nSetzen Sie das Bearbeitungsende auf Z {{bottom}} oder höher, oder stellen Sie es auf Smart zurück.",
  other: "Das Rohteil um das Bauteil konnte nicht geräumt werden: {{reason}}\nSetzen Sie die Begrenzung auf Gewählte Geometrie und wählen Sie eine Kontur.",
  stockNote: "Räumt das Rohteil um das Bauteil herum bis zum Bearbeitungsende. Das Bauteil selbst wird nie geschnitten.",
  smart: "Smart",
  smartHint: "Smart: die Unterseite des Bauteils, nie unter der Unterseite des Rohteils. Geben Sie ein Z ein, um es selbst festzulegen.",
  operatorHint: "Ihr Bearbeitungsende. Smart setzt es an die Unterseite des Bauteils.",
}

export default words
