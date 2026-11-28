// WO-3332: Pocket / Adaptive with the Stock boundary - two short lines per refusal.
// Machine-translated against the English catalogue; linguistic review remains owed.
import type { Translation } from '../../index'

const words: Translation<'stock-boundary.wo3332'> = {
  noPart: "El bruto '{{stock}}' no tiene ninguna pieza.\nAsigne una pieza a este bruto, o ponga el límite en Geometría seleccionada.",
  partFillsStock: "Nada que desbastar: la pieza llena el bruto hasta el Fondo del corte.\nPara cortar dentro de la pieza, ponga el límite en Geometría seleccionada y elija un contorno.",
  bottomAtTop: "Nada que desbastar: el Fondo del corte (Z {{z}}) está en la cara superior del bruto (Z {{top}}).\nBaje el Fondo del corte, o vuelva a ponerlo en Smart.",
  floorStockAtTop: "Nada que desbastar: el Fondo del corte más la creces de fondo llega a la cara superior del bruto (Z {{top}}).\nBaje el Fondo del corte, o deje menos creces de fondo.",
  bottomBelowStock: "El Fondo del corte (Z {{z}}) está por debajo de la cara inferior del bruto (Z {{bottom}}).\nPonga el Fondo del corte en Z {{bottom}} o más alto, o vuelva a ponerlo en Smart.",
  other: "No se pudo desbastar el bruto alrededor de la pieza: {{reason}}\nPonga el límite en Geometría seleccionada y elija un contorno.",
  stockNote: "Desbasta el bruto alrededor de la pieza hasta el Fondo del corte. La pieza en sí nunca se corta.",
  smart: "Smart",
  smartHint: "Smart: la base de la pieza, nunca por debajo de la cara inferior del bruto. Escriba una Z para fijar la suya.",
  operatorHint: "Su Fondo del corte. Smart lo pone en la base de la pieza.",
}

export default words
