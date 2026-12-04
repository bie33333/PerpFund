const fs=require("fs"),path=require("path"),crypto=require("crypto");
const {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,sendAndConfirmTransaction}=require("@solana/web3.js");
const RPC=process.env.RPC||"https://api.devnet.solana.com";
const conn=new Connection(RPC,"confirmed");
const kp=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(process.env.HOME,".config/solana/id.json"),"utf8"))));
const DRIFT=new PublicKey("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");
const STATE=new PublicKey("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");
const USDC_MINT=new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");
const SM=new PublicKey("6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3");
const SV=new PublicKey("GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg");
const UO=new PublicKey("9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV");
const TOKEN=new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA=new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const disc=n=>crypto.createHash("sha256").update(`global:${n}`).digest().subarray(0,8);
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b};
const mk=(k,s,w)=>({pubkey:k,isSigner:s,isWritable:w});
const pda=(seeds,pid=DRIFT)=>PublicKey.findProgramAddressSync(seeds,pid)[0];
const ata=(mint,owner)=>PublicKey.findProgramAddressSync([owner.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ATA)[0];
async function tryDeposit(label,extra){
  const userStats=pda([Buffer.from("user_stats"),kp.publicKey.toBuffer()]);
  const user=pda([Buffer.from("user"),kp.publicKey.toBuffer(),u16(0)]);
  const usdcAta=ata(USDC_MINT,kp.publicKey);
  const keys=[mk(STATE,0,0),mk(user,0,1),mk(userStats,0,1),mk(kp.publicKey,1,0),mk(SV,0,1),mk(usdcAta,0,1),mk(TOKEN,0,0),...extra];
  const ix=new TransactionInstruction({programId:DRIFT,keys,data:Buffer.concat([disc("deposit"),u16(0),u64(1_000_000),Buffer.from([0])])});
  try{
    const sig=await sendAndConfirmTransaction(conn,new Transaction().add(ix),[kp],{commitment:"confirmed"});
    console.log("OK",label,sig);
  }catch(e){
    const lines=(e.logs||[]).filter(l=>l.includes("Program log")||l.includes("failed")||l.includes("insufficient"));
    console.log("FAIL",label,"|",(e.message||"").split("\n")[0]);
    console.log(lines.slice(0,6).join("\n"));
  }
}
(async()=>{
  await tryDeposit("7-named-only", []);
  await tryDeposit("7+spot", [mk(SM,0,1)]);
  await tryDeposit("7+spot+uo", [mk(SM,0,1),mk(UO,0,0)]);
  await tryDeposit("7+uo+spot", [mk(UO,0,0),mk(SM,0,1)]);
  await tryDeposit("7+mint+spot+uo", [mk(USDC_MINT,0,0),mk(SM,0,1),mk(UO,0,0)]);
  await tryDeposit("7+spot+uo+mint", [mk(SM,0,1),mk(UO,0,0),mk(USDC_MINT,0,0)]);
  await tryDeposit("7+spot-readonly", [mk(SM,0,0),mk(UO,0,0)]);
})();
