// P11-11: the hover tip of every operation type: two plain sentences, what it does and when to
// use it, for a machinist (not a programmer). Never names other software (the owner 10-16).
const opTips = {
  face: 'Cuts the top of the stock flat to a set height. Use it first, so every later depth starts from a clean, known surface.',
  contour_2d: 'Runs the tool along a line or around a shape, on it, inside it or outside it. Use it to cut parts free, trim outside walls or finish the walls of a pocket.',
  pocket_2d: 'Clears all the material inside a closed shape down to its depth, pass by pass. Use it for simple pockets and recesses with a flat floor.',
  adaptive_clearing_2d: 'Clears material with a light, steady load on the side of the tool, so it can cut deep at a high feed. Use it to rough out pockets and open areas fast without overloading the end mill.',
  drill: 'Drills straight down at the centre of each hole or point you pick, with pecking if you set it. Use it for holes sized to a drill bit, and to spot holes before a bigger tool.',
  bore: 'Mills a hole bigger than the tool by spiralling down around its wall. Use it for round holes no drill bit fits, or to bring a hole to an exact size.',
  thread_mill: 'Cuts a thread in a hole or on a post with a thread mill, spiralling around one pitch per turn. Use it for threads too big to tap, or where a broken tap would ruin the part.',
  engrave: 'Runs the tool along lines and text at a set depth. Use it for lettering, layout marks and fine line work.',
  vcarve: 'Carves with a V-bit that goes deeper where the shape is wider, so corners come out sharp. Use it for signs, lettering and decoration.',
  chamfer: 'Runs a chamfer or V tool along an edge to bevel it to the size you set. Use it near the end to take the sharp edges off a part.',
  pattern: 'Cuts a decorative curve, such as a rose spiral or a sine wave, across a face. Use it for textures and ornamental finishes.',
  parallel_3d: 'Finishes a 3D surface with straight side-by-side passes that ride up and down its shape. Use it on gentle slopes and rounded areas; steep walls come out rougher.',
  waterline_3d: 'Finishes a 3D surface with level loops around it, one height at a time. Use it on steep walls, where straight passes would leave wide steps.',
  adaptive_3d: 'Roughs a 3D part out of the stock in levels, with a light, steady load on the tool. Use it first on a 3D part to take most of the material off fast and leave an even skin to finish.',
  scallop_3d: 'Finishes a 3D surface with passes that stay the same distance apart on the surface itself. Use it for one even finish over a part with both steep and flat areas.',
  steep_shallow_3d: 'Finishes steep areas with level loops and flatter areas with close side-by-side passes, in one operation. Use it when a part mixes walls and gentle slopes and both need a good finish.',
  pencil_3d: 'Runs the tool along the inside corners and creases where surfaces meet. Use it after finishing, often with a smaller tool, to clean out what is left in those corners.',
} as const

export default opTips

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'op-tips.p11-11': typeof opTips
  }
}
