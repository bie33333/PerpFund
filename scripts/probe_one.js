const fs=require("fs"),path=require("path"),crypto=require("crypto");
const {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,sendAndConfirmTransaction}=require("@solana/web3.js");
const RPC=process.env.RPC||"http://localhost:8899";
const conn=new Connection(RPC,"confirmed");
const kp=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(process.env.HOME,".config/solana/id.json"),"utf8"))));
const DRIFT=new PublicKey("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");
const STATE=new PublicKey("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");
const MINT=new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");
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
const ata=(m,o)=>PublicKey.findProgramAddressSync([o.toBuffer(),TOKEN.toBuffer(),m.toBuffer()],ATA)[0];
(async()=>{
  const userStats=pda([Buffer.from("user_stats"),kp.publicKey.toBuffer()]);
  const user=pda([Buffer.from("user"),kp.publicKey.toBuffer(),u16(0)]);
  const usdc=ata(MINT,kp.publicKey);
  const keys=[mk(STATE,0,0),mk(user,0,1),mk(userStats,0,1),mk(kp.publicKey,1,0),mk(SV,0,1),mk(usdc,0,1),mk(TOKEN,0,0),mk(UO,0,0),mk(SM,0,1),mk(MINT,0,0)];
  const ix=new TransactionInstruction({programId:DRIFT,keys,data:Buffer.concat([disc("deposit"),u16(0),u64(1_000_000),Buffer.from([0])])});
  try{
    const sig=await sendAndConfirmTransaction(conn,new Transaction().add(ix),[kp],{commitment:"confirmed"});
    console.log("OK deposit",sig);
  }catch(e){
    console.log("FAIL");
    console.log((e.logs||[]).join("\n"));
  }
  process.exit(0);
})();
