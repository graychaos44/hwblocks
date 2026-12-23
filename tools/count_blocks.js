'use strict';
module.exports=function(state){let count=0;function visit(v){count++;for(const i of Object.values(v.inputs||{}))visit(i.block||i.shadow);if(v.next)visit(v.next.block);}state.blocks.blocks.forEach(visit);return count;};
