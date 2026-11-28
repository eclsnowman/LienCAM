"""Generate the plain 100 x 60 x 20 block (WO-3329: a part the size of its stock)."""

from pathlib import Path

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer


def main() -> None:
    box = BRepPrimAPI_MakeBox(100.0, 60.0, 20.0).Shape()

    Interface_Static.SetCVal_s("write.step.unit", "MM")
    writer = STEPControl_Writer()
    writer.Transfer(box, STEPControl_AsIs)
    output = Path(__file__).with_name("fix_plain_box.step")
    if writer.Write(str(output)) != IFSelect_RetDone:
        raise RuntimeError(f"OpenCascade failed to write {output}")
    # Same normalisation as the other generators: no trailing spaces, one
    # final newline, so regeneration is deterministic.
    normalized = "\n".join(line.rstrip() for line in output.read_text().splitlines()) + "\n"
    output.write_text(normalized)


if __name__ == "__main__":
    main()
