import importlib.util, io, pathlib, tarfile, tempfile, unittest, zipfile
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
if __name__=='__main__': unittest.main()
