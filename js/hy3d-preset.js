// Preset khung xương Hy3D trích từ file user upload Hy3D_nhanvat2.fbx
// (Hy3D output 2026-12-22: FBX 7300, 52 xương mixamorig:* đủ 30 đốt ngón, Pelvis+Chest
// thay Spine1/Spine2, không twist/End, mesh 46.000 tris cao 1,80 m, mọi xương có weight).
// Chỉ học cấu trúc/vị trí khớp từ file user gửi, không chép code/tài sản Tencent.
// pos = vị trí khớp world Y-up / chiều cao 1,8 (chuẩn hoá).
export const HY3D_PRESET = {
 "source": "Hy3D_nhanvat2.fbx (Hy3D output, user upload 2026-12-22)",
 "height": 1.8,
 "bbox": {
  "min": [
   -0.719489574432373,
   0,
   -0.30537065863609314
  ],
  "max": [
   0.719489574432373,
   1.8,
   0.3053704500198364
  ]
 },
 "bones": [
  {
   "name": "mixamorig:Hips",
   "parent": null,
   "pos": [
    5.4e-05,
    0.342955,
    0.055354
   ]
  },
  {
   "name": "mixamorig:Spine",
   "parent": "mixamorig:Hips",
   "pos": [
    5.4e-05,
    0.389224,
    0.052096
   ]
  },
  {
   "name": "mixamorig:Chest",
   "parent": "mixamorig:Spine",
   "pos": [
    5.4e-05,
    0.437448,
    0.046883
   ]
  },
  {
   "name": "mixamorig:Neck",
   "parent": "mixamorig:Chest",
   "pos": [
    5.4e-05,
    0.560615,
    0.046883
   ]
  },
  {
   "name": "mixamorig:Head",
   "parent": "mixamorig:Neck",
   "pos": [
    5.4e-05,
    0.601019,
    0.044928
   ]
  },
  {
   "name": "mixamorig:LeftShoulder",
   "parent": "mixamorig:Chest",
   "pos": [
    0.032638,
    0.548233,
    0.045579
   ]
  },
  {
   "name": "mixamorig:LeftArm",
   "parent": "mixamorig:LeftShoulder",
   "pos": [
    0.099109,
    0.529986,
    0.044276
   ]
  },
  {
   "name": "mixamorig:LeftForeArm",
   "parent": "mixamorig:LeftArm",
   "pos": [
    0.192951,
    0.518256,
    0.042321
   ]
  },
  {
   "name": "mixamorig:LeftHand",
   "parent": "mixamorig:LeftForeArm",
   "pos": [
    0.268545,
    0.526076,
    0.048186
   ]
  },
  {
   "name": "mixamorig:LeftHandIndex1",
   "parent": "mixamorig:LeftHand",
   "pos": [
    0.355219,
    0.525425,
    0.074905
   ]
  },
  {
   "name": "mixamorig:LeftHandIndex2",
   "parent": "mixamorig:LeftHandIndex1",
   "pos": [
    0.370207,
    0.525425,
    0.074905
   ]
  },
  {
   "name": "mixamorig:LeftHandIndex3",
   "parent": "mixamorig:LeftHandIndex2",
   "pos": [
    0.385196,
    0.525425,
    0.074905
   ]
  },
  {
   "name": "mixamorig:LeftHandMiddle1",
   "parent": "mixamorig:LeftHand",
   "pos": [
    0.355218,
    0.525425,
    0.059916
   ]
  },
  {
   "name": "mixamorig:LeftHandMiddle2",
   "parent": "mixamorig:LeftHandMiddle1",
   "pos": [
    0.370207,
    0.525425,
    0.059916
   ]
  },
  {
   "name": "mixamorig:LeftHandMiddle3",
   "parent": "mixamorig:LeftHandMiddle2",
   "pos": [
    0.385196,
    0.525425,
    0.059916
   ]
  },
  {
   "name": "mixamorig:LeftHandRing1",
   "parent": "mixamorig:LeftHand",
   "pos": [
    0.355219,
    0.525425,
    0.044928
   ]
  },
  {
   "name": "mixamorig:LeftHandRing2",
   "parent": "mixamorig:LeftHandRing1",
   "pos": [
    0.370207,
    0.525425,
    0.044928
   ]
  },
  {
   "name": "mixamorig:LeftHandRing3",
   "parent": "mixamorig:LeftHandRing2",
   "pos": [
    0.385196,
    0.525425,
    0.044928
   ]
  },
  {
   "name": "mixamorig:LeftHandPinky1",
   "parent": "mixamorig:LeftHand",
   "pos": [
    0.355219,
    0.525425,
    0.030591
   ]
  },
  {
   "name": "mixamorig:LeftHandPinky2",
   "parent": "mixamorig:LeftHandPinky1",
   "pos": [
    0.370207,
    0.525425,
    0.030591
   ]
  },
  {
   "name": "mixamorig:LeftHandPinky3",
   "parent": "mixamorig:LeftHandPinky2",
   "pos": [
    0.385196,
    0.525425,
    0.030591
   ]
  },
  {
   "name": "mixamorig:LeftHandThumb1",
   "parent": "mixamorig:LeftHand",
   "pos": [
    0.325893,
    0.52347,
    0.091848
   ]
  },
  {
   "name": "mixamorig:LeftHandThumb2",
   "parent": "mixamorig:LeftHandThumb1",
   "pos": [
    0.34023,
    0.518256,
    0.10032
   ]
  },
  {
   "name": "mixamorig:LeftHandThumb3",
   "parent": "mixamorig:LeftHandThumb2",
   "pos": [
    0.353915,
    0.513043,
    0.106837
   ]
  },
  {
   "name": "mixamorig:RightShoulder",
   "parent": "mixamorig:Chest",
   "pos": [
    -0.03253,
    0.548233,
    0.045579
   ]
  },
  {
   "name": "mixamorig:RightArm",
   "parent": "mixamorig:RightShoulder",
   "pos": [
    -0.099001,
    0.529986,
    0.044276
   ]
  },
  {
   "name": "mixamorig:RightForeArm",
   "parent": "mixamorig:RightArm",
   "pos": [
    -0.192843,
    0.518256,
    0.042321
   ]
  },
  {
   "name": "mixamorig:RightHand",
   "parent": "mixamorig:RightForeArm",
   "pos": [
    -0.268437,
    0.526076,
    0.048186
   ]
  },
  {
   "name": "mixamorig:RightHandIndex1",
   "parent": "mixamorig:RightHand",
   "pos": [
    -0.355111,
    0.525425,
    0.074905
   ]
  },
  {
   "name": "mixamorig:RightHandIndex2",
   "parent": "mixamorig:RightHandIndex1",
   "pos": [
    -0.370099,
    0.525425,
    0.074905
   ]
  },
  {
   "name": "mixamorig:RightHandIndex3",
   "parent": "mixamorig:RightHandIndex2",
   "pos": [
    -0.385088,
    0.525425,
    0.074905
   ]
  },
  {
   "name": "mixamorig:RightHandMiddle1",
   "parent": "mixamorig:RightHand",
   "pos": [
    -0.355111,
    0.525425,
    0.059916
   ]
  },
  {
   "name": "mixamorig:RightHandMiddle2",
   "parent": "mixamorig:RightHandMiddle1",
   "pos": [
    -0.370099,
    0.525425,
    0.059916
   ]
  },
  {
   "name": "mixamorig:RightHandMiddle3",
   "parent": "mixamorig:RightHandMiddle2",
   "pos": [
    -0.385088,
    0.525425,
    0.059916
   ]
  },
  {
   "name": "mixamorig:RightHandRing1",
   "parent": "mixamorig:RightHand",
   "pos": [
    -0.355111,
    0.525425,
    0.044928
   ]
  },
  {
   "name": "mixamorig:RightHandRing2",
   "parent": "mixamorig:RightHandRing1",
   "pos": [
    -0.370099,
    0.525425,
    0.044928
   ]
  },
  {
   "name": "mixamorig:RightHandRing3",
   "parent": "mixamorig:RightHandRing2",
   "pos": [
    -0.385088,
    0.525425,
    0.044928
   ]
  },
  {
   "name": "mixamorig:RightHandPinky1",
   "parent": "mixamorig:RightHand",
   "pos": [
    -0.355111,
    0.525425,
    0.030591
   ]
  },
  {
   "name": "mixamorig:RightHandPinky2",
   "parent": "mixamorig:RightHandPinky1",
   "pos": [
    -0.370099,
    0.525425,
    0.030591
   ]
  },
  {
   "name": "mixamorig:RightHandPinky3",
   "parent": "mixamorig:RightHandPinky2",
   "pos": [
    -0.385088,
    0.525425,
    0.030591
   ]
  },
  {
   "name": "mixamorig:RightHandThumb1",
   "parent": "mixamorig:RightHand",
   "pos": [
    -0.325785,
    0.52347,
    0.091848
   ]
  },
  {
   "name": "mixamorig:RightHandThumb2",
   "parent": "mixamorig:RightHandThumb1",
   "pos": [
    -0.340122,
    0.518256,
    0.10032
   ]
  },
  {
   "name": "mixamorig:RightHandThumb3",
   "parent": "mixamorig:RightHandThumb2",
   "pos": [
    -0.353807,
    0.513043,
    0.106837
   ]
  },
  {
   "name": "mixamorig:Pelvis",
   "parent": "mixamorig:Hips",
   "pos": [
    5.4e-05,
    0.332528,
    0.055354
   ]
  },
  {
   "name": "mixamorig:LeftUpLeg",
   "parent": "mixamorig:Pelvis",
   "pos": [
    0.048278,
    0.319494,
    0.055354
   ]
  },
  {
   "name": "mixamorig:LeftLeg",
   "parent": "mixamorig:LeftUpLeg",
   "pos": [
    0.0763,
    0.183293,
    0.051444
   ]
  },
  {
   "name": "mixamorig:LeftFoot",
   "parent": "mixamorig:LeftLeg",
   "pos": [
    0.097806,
    0.045138,
    0.039714
   ]
  },
  {
   "name": "mixamorig:LeftToeBase",
   "parent": "mixamorig:LeftFoot",
   "pos": [
    0.123221,
    0.00343,
    0.099668
   ]
  },
  {
   "name": "mixamorig:RightUpLeg",
   "parent": "mixamorig:Pelvis",
   "pos": [
    -0.04817,
    0.319494,
    0.055354
   ]
  },
  {
   "name": "mixamorig:RightLeg",
   "parent": "mixamorig:RightUpLeg",
   "pos": [
    -0.076192,
    0.183293,
    0.051444
   ]
  },
  {
   "name": "mixamorig:RightFoot",
   "parent": "mixamorig:RightLeg",
   "pos": [
    -0.097698,
    0.045138,
    0.039714
   ]
  },
  {
   "name": "mixamorig:RightToeBase",
   "parent": "mixamorig:RightFoot",
   "pos": [
    -0.123113,
    0.00343,
    0.099668
   ]
  }
 ]
};
