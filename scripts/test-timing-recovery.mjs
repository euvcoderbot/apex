import test from 'node:test';
import assert from 'node:assert/strict';
import {sameLap,addPitTimes,preservesPitCoverage} from './timing-recovery.mjs';
test('qualifying garage time requires matching lap and three sector times',()=>{
 const lap={lap:6,in_lap:true,time:181.108,s1:39.104,s2:58.998,s3:83.006};
 const row={lap_number:6,lap_duration:273.917,duration_sector_1:39.104,duration_sector_2:58.998,duration_sector_3:83.006};
 assert(sameLap(lap,row));
 for(const changed of [{lap_number:7},{duration_sector_2:59}])assert(!sameLap(lap,{...row,...changed}));
 assert(!sameLap({...lap,in_lap:false},row));
});
test('partial repairs preserve every earlier measurement and reject ambiguous matches',()=>{
 const before={event:'Test',year:2026,stationary_status:'partial',visits:[1,2,3].map(lap=>({driver_number:'7',driver:'ABC',lap,lane_duration:25,stop_duration:lap===1?2:null})),timing_coverage:{visits:3,stationary_timed:1,lane_timed:3}};
 const after=structuredClone(before);
 const row={driver_number:7,lap_number:2,lane_duration:25.02,stop_duration:3,session_key:10};
 assert.throws(()=>addPitTimes(after,[row],9));
 assert.equal(addPitTimes(after,[row,row],10),0);
 assert.equal(addPitTimes(after,[row],10),1);
 assert(preservesPitCoverage(before,after));
 after.visits[0].stop_duration=null;
 assert(!preservesPitCoverage(before,after));
});
