// Preset khung xương Meshy trích từ file user upload Team1gantz_nammeshy_output.glb
// (Meshy output 2026-12-22: 28 joint mixamorig:*, chỉ ngón Middle mỗi tay, mesh 46.000 tris, cao 1,80 m).
// pos = vị trí khớp world / chiều cao 1,8 (chuẩn hoá), quat = rotation local gốc.
export const MESHY_PRESET = {
 "source": "Team1gantz_nammeshy_output.glb (Meshy output, user upload 2026-12-22)",
 "height": 1.8,
 "bbox": {
  "min": [
   -0.738925,
   0,
   -0.340333
  ],
  "max": [
   0.738925,
   1.8,
   0.340333
  ]
 },
 "bones": [
  {
   "name": "mixamorig:Hips",
   "parent": null,
   "pos": [
    0.0,
    0.398438,
    0.019531
   ],
   "quat": [
    -0.045312,
    -1e-06,
    0.0,
    0.998973
   ]
  },
  {
   "name": "mixamorig:Spine",
   "parent": "mixamorig:Hips",
   "pos": [
    0.0,
    0.441406,
    0.015625
   ],
   "quat": [
    0.006944,
    -6e-06,
    -0.0,
    0.999976
   ]
  },
  {
   "name": "mixamorig:Spine1",
   "parent": "mixamorig:Spine",
   "pos": [
    0.0,
    0.492188,
    0.011719
   ],
   "quat": [
    -0.027893,
    0.0,
    0.0,
    0.999611
   ]
  },
  {
   "name": "mixamorig:Spine2",
   "parent": "mixamorig:Spine1",
   "pos": [
    0.0,
    0.550781,
    0.003906
   ],
   "quat": [
    0.066232,
    7e-06,
    -0.0,
    0.997804
   ]
  },
  {
   "name": "mixamorig:Neck",
   "parent": "mixamorig:Spine2",
   "pos": [
    0.0,
    0.617188,
    0.003906
   ],
   "quat": [
    0.027747,
    0.0,
    0.0,
    0.999615
   ]
  },
  {
   "name": "mixamorig:Head",
   "parent": "mixamorig:Neck",
   "pos": [
    0.0,
    0.6875,
    0.007812
   ],
   "quat": [
    0.0,
    -0.0,
    0.0,
    1
   ]
  },
  {
   "name": "mixamorig:LeftShoulder",
   "parent": "mixamorig:Spine2",
   "pos": [
    0.027344,
    0.609375,
    0.003906
   ],
   "quat": [
    0.578568,
    0.41605,
    -0.542056,
    0.445351
   ]
  },
  {
   "name": "mixamorig:LeftArm",
   "parent": "mixamorig:LeftShoulder",
   "pos": [
    0.085938,
    0.59375,
    0.007812
   ],
   "quat": [
    -0.083213,
    -0.002391,
    -0.01733,
    0.996378
   ]
  },
  {
   "name": "mixamorig:LeftForeArm",
   "parent": "mixamorig:LeftArm",
   "pos": [
    0.210937,
    0.582031,
    0.011719
   ],
   "quat": [
    -0.065764,
    0.00279,
    0.101933,
    0.992611
   ]
  },
  {
   "name": "mixamorig:LeftHand",
   "parent": "mixamorig:LeftForeArm",
   "pos": [
    0.308594,
    0.585938,
    0.035156
   ],
   "quat": [
    -0.0,
    -0.0,
    0.0,
    1
   ]
  },
  {
   "name": "mixamorig:LeftHandMiddle1",
   "parent": "mixamorig:LeftHand",
   "pos": [
    0.371094,
    0.585938,
    0.046875
   ],
   "quat": [
    -0.043078,
    0.998883,
    0.01942,
    0.000848
   ]
  },
  {
   "name": "mixamorig:LeftHandMiddle2",
   "parent": "mixamorig:LeftHandMiddle1",
   "pos": [
    0.382813,
    0.585938,
    0.050781
   ],
   "quat": [
    -0.0,
    0.0,
    0.038363,
    0.999264
   ]
  },
  {
   "name": "mixamorig:LeftHandMiddle3",
   "parent": "mixamorig:LeftHandMiddle2",
   "pos": [
    0.398438,
    0.585937,
    0.054687
   ],
   "quat": [
    0.0,
    0.0,
    -0.0,
    1
   ]
  },
  {
   "name": "mixamorig:RightShoulder",
   "parent": "mixamorig:Spine2",
   "pos": [
    -0.027344,
    0.609375,
    0.003906
   ],
   "quat": [
    0.578564,
    -0.416047,
    0.54206,
    0.445353
   ]
  },
  {
   "name": "mixamorig:RightArm",
   "parent": "mixamorig:RightShoulder",
   "pos": [
    -0.085938,
    0.59375,
    0.007812
   ],
   "quat": [
    -0.083213,
    0.002387,
    0.017329,
    0.996378
   ]
  },
  {
   "name": "mixamorig:RightForeArm",
   "parent": "mixamorig:RightArm",
   "pos": [
    -0.210938,
    0.582031,
    0.011719
   ],
   "quat": [
    -0.065762,
    -0.002773,
    -0.101934,
    0.992611
   ]
  },
  {
   "name": "mixamorig:RightHand",
   "parent": "mixamorig:RightForeArm",
   "pos": [
    -0.308594,
    0.585937,
    0.035156
   ],
   "quat": [
    -0.0,
    -0.0,
    -0.0,
    1
   ]
  },
  {
   "name": "mixamorig:RightHandMiddle1",
   "parent": "mixamorig:RightHand",
   "pos": [
    -0.371094,
    0.585937,
    0.046875
   ],
   "quat": [
    -0.113784,
    -0.993315,
    -0.019313,
    0.002202
   ]
  },
  {
   "name": "mixamorig:RightHandMiddle2",
   "parent": "mixamorig:RightHandMiddle1",
   "pos": [
    -0.378906,
    0.585937,
    0.050781
   ],
   "quat": [
    -0.0,
    0.0,
    -0.109108,
    0.99403
   ]
  },
  {
   "name": "mixamorig:RightHandMiddle3",
   "parent": "mixamorig:RightHandMiddle2",
   "pos": [
    -0.394531,
    0.585937,
    0.054687
   ],
   "quat": [
    -0.0,
    -0.0,
    -1e-06,
    1
   ]
  },
  {
   "name": "mixamorig:LeftUpLeg",
   "parent": "mixamorig:Hips",
   "pos": [
    0.054688,
    0.371094,
    0.019531
   ],
   "quat": [
    0.001977,
    0.068282,
    -0.995989,
    0.057786
   ]
  },
  {
   "name": "mixamorig:LeftLeg",
   "parent": "mixamorig:LeftUpLeg",
   "pos": [
    0.074219,
    0.203125,
    0.011719
   ],
   "quat": [
    -0.003017,
    0.002266,
    0.007511,
    0.999965
   ]
  },
  {
   "name": "mixamorig:LeftFoot",
   "parent": "mixamorig:LeftLeg",
   "pos": [
    0.09375,
    0.054688,
    0.003906
   ],
   "quat": [
    0.480339,
    -0.040053,
    -0.00736,
    0.876137
   ]
  },
  {
   "name": "mixamorig:LeftToeBase",
   "parent": "mixamorig:LeftFoot",
   "pos": [
    0.101563,
    0.007813,
    0.070312
   ],
   "quat": [
    0.0,
    -0.06006,
    -0.0,
    0.998195
   ]
  },
  {
   "name": "mixamorig:RightUpLeg",
   "parent": "mixamorig:Hips",
   "pos": [
    -0.054687,
    0.371094,
    0.019531
   ],
   "quat": [
    0.001978,
    -0.068282,
    0.995989,
    0.057787
   ]
  },
  {
   "name": "mixamorig:RightLeg",
   "parent": "mixamorig:RightUpLeg",
   "pos": [
    -0.074219,
    0.203125,
    0.011719
   ],
   "quat": [
    -0.003017,
    -0.00227,
    -0.007511,
    0.999965
   ]
  },
  {
   "name": "mixamorig:RightFoot",
   "parent": "mixamorig:RightLeg",
   "pos": [
    -0.09375,
    0.054688,
    0.003906
   ],
   "quat": [
    0.480339,
    0.040056,
    0.007358,
    0.876137
   ]
  },
  {
   "name": "mixamorig:RightToeBase",
   "parent": "mixamorig:RightFoot",
   "pos": [
    -0.101563,
    0.007813,
    0.070312
   ],
   "quat": [
    0.0,
    0.059566,
    0.0,
    0.998224
   ]
  }
 ]
};
