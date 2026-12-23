'use strict';
// Real workspace serialization, imported affine/ReLU circuits and metadata survive a round trip.
const B=require('./block_state.js'),H=require('../web/hwcore.js'),assert=require('node:assert/strict');
for(const scene of ['connect4','duel','state']){
 const c=require('../connections/'+scene+'_linear_input_11.circuit.json'),workspace={};
 B.fromCircuit(workspace,c);
 const saved={...workspace.state,learnedConnections:workspace.learnedConnections_};
 const d=B.compileState(saved);
 assert.deepEqual(JSON.parse(JSON.stringify(d.learnedConnections)),c.learnedConnections);
 assert.equal(H.statistics(H.compile(d)).learnedConnections,1);
 const a=H.createRunner(H.compile(c)),b=H.createRunner(H.compile(d));
 for(const v of [-.5,0,.1,.5])assert.deepEqual(Object.values(a.step(Array(c.cells.length).fill(v)).outputs).map(H.hex),Object.values(b.step(Array(c.cells.length).fill(v)).outputs).map(H.hex));
 console.log(scene+': learned connector editor round trip passed');
}
