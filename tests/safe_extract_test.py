import importlib.util, io, pathlib, tarfile, tempfile, unittest, zipfile
from unittest import mock
SPEC=importlib.util.spec_from_file_location('safe_extract',pathlib.Path(__file__).parents[1]/'scripts/safe-extract.py')
module=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)
def tar_with(root,entries):
    archive=pathlib.Path(root)/'release.tgz'
    with tarfile.open(archive,'w:gz') as tar:
        for name,kind,data in entries:
            item=tarfile.TarInfo(name);item.type=kind;item.size=len(data);tar.addfile(item,io.BytesIO(data))
    return archive
class SafeExtractTests(unittest.TestCase):
    def assert_rejected_before_writes(self,entries):
        with tempfile.TemporaryDirectory() as root:
            archive=tar_with(root,entries)
            with self.assertRaises(ValueError): module.extract_tar(archive,pathlib.Path(root)/'out')
            self.assertFalse((pathlib.Path(root)/'out').exists())
    def test_traversal_rejected(self): self.assert_rejected_before_writes([('../escape',tarfile.REGTYPE,b'')])
    def test_absolute_path_rejected(self): self.assert_rejected_before_writes([('/absolute',tarfile.REGTYPE,b'')])
    def test_symlink_rejected(self): self.assert_rejected_before_writes([('link',tarfile.SYMTYPE,b'')])
    def test_fifo_rejected(self): self.assert_rejected_before_writes([('pipe',tarfile.FIFOTYPE,b'')])
    def test_duplicate_rejected(self): self.assert_rejected_before_writes([('release.json',tarfile.REGTYPE,b'{}'),('release.json',tarfile.REGTYPE,b'{}')])
    def test_file_as_parent_rejected(self): self.assert_rejected_before_writes([('dist',tarfile.REGTYPE,b'x'),('dist/index.js',tarfile.REGTYPE,b'x')])
    def test_valid_tar_extracted(self):
        with tempfile.TemporaryDirectory() as root:
            archive=tar_with(root,[('./release.json',tarfile.REGTYPE,b'{}')])
            module.extract_tar(archive,pathlib.Path(root)/'out')
            self.assertEqual((pathlib.Path(root)/'out/release.json').read_text(),'{}')
    def test_existing_destination_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            archive=tar_with(root,[('release.json',tarfile.REGTYPE,b'{}')])
            (pathlib.Path(root)/'out').mkdir()
            with self.assertRaises(ValueError): module.extract_tar(archive,pathlib.Path(root)/'out')
    def test_wrapper_with_unexpected_member_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            archive=pathlib.Path(root)/'bad.zip'
            with zipfile.ZipFile(archive,'w') as z: z.writestr('../escape','x')
            with self.assertRaises(ValueError): module.extract_zip(archive,pathlib.Path(root)/'out')
    def test_wrapper_with_exact_members_extracted(self):
        with tempfile.TemporaryDirectory() as root:
            archive=pathlib.Path(root)/'good.zip'
            with zipfile.ZipFile(archive,'w') as z:
                z.writestr('release.tgz','tgz');z.writestr('release.tgz.sha256','sum')
            module.extract_zip(archive,pathlib.Path(root)/'out')
            self.assertEqual(sorted(p.name for p in (pathlib.Path(root)/'out').iterdir()),['release.tgz','release.tgz.sha256'])
class Zeros(io.RawIOBase):
    def __init__(self,size): self.left=size
    def readable(self): return True
    def readinto(self,buffer):
        n=min(len(buffer),self.left);buffer[:n]=bytes(n);self.left-=n;return n
MiB=1024*1024
class SafeExtractLimitTests(unittest.TestCase):
    def rejected(self,call,message):
        with self.assertRaises(ValueError) as caught: call()
        self.assertEqual(str(caught.exception),message)
    def test_wrapper_with_one_wrong_name_rejected_before_writes(self):
        with tempfile.TemporaryDirectory() as root:
            archive=pathlib.Path(root)/'bad.zip'
            with zipfile.ZipFile(archive,'w') as z:
                z.writestr('release.tgz','tgz');z.writestr('release.tgz.sha512','sum')
            self.rejected(lambda: module.extract_zip(archive,pathlib.Path(root)/'out'),'Unexpected artifact wrapper')
            self.assertFalse((pathlib.Path(root)/'out').exists())
    def test_wrapper_symlink_member_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            archive=pathlib.Path(root)/'link.zip'
            with zipfile.ZipFile(archive,'w') as z:
                link=zipfile.ZipInfo('release.tgz');link.external_attr=0o120777<<16
                z.writestr(link,'/etc/passwd');z.writestr('release.tgz.sha256','sum')
            self.rejected(lambda: module.extract_zip(archive,pathlib.Path(root)/'out'),'Artifact link')
            # The wrapper directory is created before members are checked; the deployer
            # removes its scratch directory in a finally block.
            self.assertEqual(list((pathlib.Path(root)/'out').iterdir()),[])
    def test_wrapper_over_256_mib_rejected_before_writes(self):
        with tempfile.TemporaryDirectory() as root:
            archive=pathlib.Path(root)/'big.zip'
            with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=1) as z:
                with z.open('release.tgz','w',force_zip64=True) as target:
                    chunk=bytes(MiB)
                    for _ in range(257): target.write(chunk)
                z.writestr('release.tgz.sha256','sum')
            self.rejected(lambda: module.extract_zip(archive,pathlib.Path(root)/'out'),'Artifact too large')
            self.assertFalse((pathlib.Path(root)/'out').exists())
    def test_tar_member_over_128_mib_rejected_before_writes(self):
        with tempfile.TemporaryDirectory() as root:
            archive=pathlib.Path(root)/'big.tgz'
            with tarfile.open(archive,'w:gz',compresslevel=1) as tar:
                item=tarfile.TarInfo('dist/big.js');item.size=128*MiB+1
                tar.addfile(item,io.BufferedReader(Zeros(item.size)))
            self.rejected(lambda: module.extract_tar(archive,pathlib.Path(root)/'out'),'Archive expanded size limit')
            self.assertFalse((pathlib.Path(root)/'out').exists())
    def test_tar_total_over_limit_rejected_before_writes(self):
        with tempfile.TemporaryDirectory() as root:
            archive=tar_with(root,[('a',tarfile.REGTYPE,b'12345678'),('b',tarfile.REGTYPE,b'12345678')])
            with mock.patch.object(module,'MAX',15):
                self.rejected(lambda: module.extract_tar(archive,pathlib.Path(root)/'out'),'Archive expanded size limit')
            self.assertFalse((pathlib.Path(root)/'out').exists())
    def test_tar_total_at_limit_extracted(self):
        with tempfile.TemporaryDirectory() as root:
            archive=tar_with(root,[('a',tarfile.REGTYPE,b'12345678'),('b',tarfile.REGTYPE,b'12345678')])
            with mock.patch.object(module,'MAX',16):
                module.extract_tar(archive,pathlib.Path(root)/'out')
            self.assertEqual(sorted(p.name for p in (pathlib.Path(root)/'out').iterdir()),['a','b'])
if __name__=='__main__': unittest.main()
