import { lazy, type ReactNode } from "react";
import type { ToolId } from "./registry";

// One chunk per tool: opening the timer does not download the note editor.
const Dilution = lazy(() => import("./DilutionTool")),
  Molarity = lazy(() => import("./MolarityTool")),
  Mix = lazy(() => import("./MixTool")),
  Plate = lazy(() => import("./PlateTool")),
  ImageEditor = lazy(() => import("./ImageTool")),
  Culture = lazy(() => import("./CultureTool")),
  CellCounter = lazy(() => import("./CellCounterTool")),
  Primer = lazy(() => import("./PrimerTool")),
  NucleicAcid = lazy(() => import("./NucleicAcidTool")),
  Timer = lazy(() => import("./TimerTool")),
  Alarm = lazy(() => import("./AlarmTool")),
  Counter = lazy(() => import("./CounterTool")),
  Calculator = lazy(() => import("./CalculatorTool")),
  Unit = lazy(() => import("./UnitTool")),
  Equation = lazy(() => import("./EquationTool")),
  Calibration = lazy(() => import("./CalibrationTool")),
  Notes = lazy(() => import("./NotesTool")),
  Calendar = lazy(() => import("./CalendarTool")),
  Amino = lazy(() => import("./AminoTool")),
  Codon = lazy(() => import("./CodonTool")),
  Ladder = lazy(() => import("./LadderTool")),
  Periodic = lazy(() => import("./PeriodicTool"));

const screens: Record<ToolId, ReactNode> = {
  dilution: <Dilution />,
  molarity: <Molarity />,
  "master-mix": <Mix />,
  "medium-buffer": <Mix medium />,
  "plate-labelling": <Plate />,
  "gel-blot": <ImageEditor gel />,
  "image-measurer": <ImageEditor />,
  "cell-culture": <Culture />,
  "cell-counter": <CellCounter />,
  primer: <Primer />,
  "nucleic-acid": <NucleicAcid />,
  timer: <Timer />,
  stopwatch: <Timer stopwatch />,
  alarm: <Alarm />,
  counter: <Counter />,
  calculator: <Calculator />,
  "unit-converter": <Unit />,
  "custom-equation": <Equation />,
  "calibration-curve": <Calibration />,
  notes: <Notes />,
  calendar: <Calendar />,
  "amino-acids": <Amino />,
  codons: <Codon />,
  ladders: <Ladder />,
  "periodic-table": <Periodic />,
};

export default function ToolScreen({ id }: { id: ToolId }) {
  return screens[id];
}
