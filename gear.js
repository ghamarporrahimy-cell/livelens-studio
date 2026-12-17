/* Editable camera profiles. Optical equivalents are in mm, LensInfo is in physical units. */
(function(root){
const all=[];
function camera(brand,make,model,software,optics,alias='',lensMake=make,kind='camera'){
 const lenses=optics.map(([lens,focal,eq,f,info,label])=>({lens,focal,eq,f,info:info||[focal,focal,f,f],label:label||eq+' mm'}));
 all.push({brand,make,model,software,alias,lensMake,lenses,kind});
}
const duo=[2.22,5.96,1.6,2.2],main=[5.96,26,1.6,'1×'],wide=[2.22,13,2.2,'0.5×'],crop=[5.96,52,1.6,'2×'],
 pro=[6.765,24,1.78,'1×'],proCrop=[6.765,48,1.78,'2×'],pWide=[2.22,13,2.2,'0.5×'],tele=[15.66,120,2.8,'5×'],t3=[9,77,2.8,'3×'];
function apple(name,info,list,which='back triple camera',ver='26.2',alias=''){
 const model='iPhone '+name;
 camera('Apple','Apple',model,ver,list.map(([mm,eq,f,label])=>[model+' '+which+' '+mm+'mm f/'+f,mm,eq,f,info,label]),alias,'Apple','phone');
}
apple('Duo',duo,[main,wide,crop],'back dual wide camera','26.2','自定义方案');
for(const v of ['17 Pro Max','17 Pro'])apple(v,[2.22,14.2,1.78,2.8],[pro,pWide,proCrop,[14.2,100,2.8,'4×'],[14.2,200,2.8,'8×']]);
apple('Air',[5.96,5.96,1.6,1.6],[main,crop],'back camera','26.2','iPhone 17 Air');
apple('17',duo,[main,wide,crop],'back dual wide camera');
for(const v of ['16 Pro Max','16 Pro','15 Pro Max'])apple(v,[2.22,15.66,1.78,2.8],[pro,pWide,proCrop,tele],'back triple camera','18.2');
for(const v of ['16','16 Plus'])apple(v,[1.54,5.96,1.6,2.2],[main,[1.54,13,2.2,'0.5×'],crop],'back dual wide camera','18.2');
for(const v of ['15','15 Plus'])apple(v,[1.54,5.96,1.6,2.4],[main,[1.54,13,2.4,'0.5×'],crop],'back dual wide camera','18.2');
for(const v of ['15 Pro','14 Pro Max','14 Pro'])apple(v,[2.22,9,1.78,2.8],[pro,pWide,proCrop,t3],'back triple camera','18.2');
apple('16e',[4.2,4.2,1.6,1.6],[[4.2,26,1.6,'1×'],[4.2,52,1.6,'2×']],'back camera','18.4');
apple('13 Pro',[1.57,9,1.5,2.8],[[5.7,26,1.5,'1×'],[1.57,13,1.8,'0.5×'],t3],'back triple camera','17.6');
const xf=[['XF23mmF1.4 R LM WR',23,35,1.4],['XF35mmF1.4 R',35,53,1.4],['XF56mmF1.2 R WR',56,85,1.2],['XF16-55mmF2.8 R LM WR II',33,50,2.8,[16,55,2.8,2.8]],['XF27mmF2.8 R WR',27,41,2.8]];
const gf=[['GF55mmF1.7 R WR',55,44,1.7],['GF80mmF1.7 R WR',80,63,1.7],['GF45mmF2.8 R WR',45,36,2.8]];
function fuji(m,ls,v){camera('FUJIFILM','FUJIFILM',m,'Digital Camera '+m+' Ver'+v,ls,'富士');}
fuji('X100VI',[['FUJINON 23mmF2',23,35,2]],'1.21');
fuji('X100V',[['FUJINON 23mmF2',23,35,2]],'3.01');
for(const [m,v] of [['X-T5','4.10'],['X-S20','3.10'],['X-M5','1.10'],['X-T50','1.10'],['X-H2','5.00']])fuji(m,xf,v);
fuji('GFX100 II',gf,'2.10');fuji('GFX100S II',gf,'1.10');
function leica(m,ls,v){camera('LEICA','LEICA CAMERA AG','LEICA '+m,v,ls,'徕卡 莱卡','LEICA');}
leica('Q3',[['SUMMILUX 1:1.7/28 ASPH.',28,28,1.7]],'3.1.1');
leica('Q3 43',[['APO-SUMMICRON 1:2/43 ASPH.',43,43,2]],'3.1.1');
leica('Q2',[['SUMMILUX 1:1.7/28 ASPH.',28,28,1.7]],'5.1');
leica('M11',[['Summilux-M 35mm f/1.4 ASPH.',35,35,1.4],['Summilux-M 50mm f/1.4 ASPH.',50,50,1.4]],'2.2.3');
leica('SL3',[['APO-Summicron-SL 35mm f/2 ASPH.',35,35,2],['Vario-Elmarit-SL 24-70 f/2.8 ASPH.',50,50,2.8,[24,70,2.8,2.8]]],'2.0.1');
for(const [m,mm,eq,v] of [['III',18.3,28,'1.91'],['IIIx',26.1,40,'1.41']])camera('RICOH','RICOH IMAGING COMPANY, LTD.','RICOH GR '+m,'RICOH GR '+m+' Ver. '+v,[['GR LENS '+mm+'mm F2.8',mm,eq,2.8]],'理光 GR'+m,'RICOH');
const gm=[['FE 24-70mm F2.8 GM II',24,24,2.8,[24,70,2.8,2.8]],['FE 35mm F1.4 GM',35,35,1.4],['FE 50mm F1.2 GM',50,50,1.2],['FE 85mm F1.4 GM II',85,85,1.4]];
for(const [m,alias,v] of [['7M4','A7M4 A7 IV','4.00'],['7CR','A7CR','2.00'],['7CM2','A7C2 A7C II','2.00'],['7RM5','A7R5 A7R V','3.00'],['1M2','A1 II','2.00']])camera('SONY','SONY','ILCE-'+m,'ILCE-'+m+' v'+v,gm,'索尼 '+alias);
const rf=[['RF24-70mm F2.8 L IS USM',35,35,2.8,[24,70,2.8,2.8]],['RF50mm F1.2 L USM',50,50,1.2],['RF85mm F1.2 L USM',85,85,1.2]];
for(const [m,v] of [['R5 Mark II','1.1.0'],['R6 Mark II','1.5.0'],['R8','1.4.0'],['R5','2.0.0']])camera('Canon','Canon','Canon EOS '+m,'Firmware Version '+v,rf,'佳能');
camera('Canon','Canon','Canon PowerShot G7 X Mark III','Firmware Version 1.3.2',[['8.8-36.8mm',8.8,24,1.8,[8.8,36.8,1.8,2.8]],['8.8-36.8mm',36.8,100,2.8,[8.8,36.8,1.8,2.8]]],'佳能 G7X3');
const nz=[['NIKKOR Z 24-70mm f/2.8 S',24,24,2.8,[24,70,2.8,2.8]],['NIKKOR Z 50mm f/1.2 S',50,50,1.2],['NIKKOR Z 35mm f/1.4',35,35,1.4]];
for(const [m,v] of [['f','2.00'],['8','2.10'],['6III','1.10'],['9','5.00']])camera('Nikon','NIKON CORPORATION','NIKON Z '+m,'Ver.'+v,nz,'尼康 Z'+m,'NIKON');
const xcd=[['XCD 2,5/38V',38,30,2.5],['XCD 2,5/55V',55,43,2.5],['XCD 2,5/90V',90,71,2.5]];
camera('Hasselblad','Hasselblad','X2D 100C','3.3.0',xcd,'哈苏');
camera('Hasselblad','Hasselblad','907X CFV 100C','2.0.0',xcd,'哈苏');
function phone(brand,m,version,maker,rows,alias){
 camera(brand,brand,m,version,rows.map(([fl,eq,f])=>[maker+' '+fl+'mm f/'+f,fl,eq,f]),alias,maker,'phone');
}
phone('Xiaomi','Xiaomi 15 Ultra','HyperOS 2','LEICA',[[8.72,23,1.63],[2.15,14,2.2],[11.7,70,1.8],[22.46,100,2.6]],'小米 15 徕卡');
phone('vivo','vivo X200 Ultra','OriginOS 5','ZEISS',[[10.05,35,1.69],[3.69,14,2],[22.48,85,2.27]],'蔡司');
phone('OPPO','OPPO Find X8 Ultra','ColorOS 15','Hasselblad',[[8.67,23,1.8],[11.7,70,2.1],[25.2,135,3.1]],'哈苏');
phone('HUAWEI','HUAWEI Pura 80 Ultra','HarmonyOS 5.1','HUAWEI XMAGE',[[8.67,23,1.6],[2.28,13,2.2],[14.6,83,2.4],[37.3,212,3.6]],'华为');
camera('DJI','DJI','Osmo Pocket 3','01.06.08.04',[['DJI Osmo Pocket 3 6.5mm F2.0',6.5,20,2]],'大疆 口袋相机');
root.GEAR=all;
})(globalThis);
