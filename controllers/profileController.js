const { findUserById, updateUser } = require('../models/userModel');
const { isProductionRuntime } = require('../config/storageMode');

function errorDetail(error) {
    return isProductionRuntime() ? undefined : error.message;
}

async function getProfile(req, res) {
    try {
        const user = await findUserById(req.user.id, req.user.email);

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        return res.json({
            success: true,
            user
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Server error',
            error: errorDetail(error)
        });
    }
}

async function updateProfile(req, res) {
    try {
        const { name } = req.body;
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
            return res.status(400).json({
                success: false,
                message: 'Name is required (max 100 characters)'
            });
        }

        const updatedUser = await updateUser(req.user.id, { name: name.trim() }, req.user.email);
        return res.json({
            success: true,
            message: 'Profile updated successfully',
            user: updatedUser
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Server error',
            error: errorDetail(error)
        });
    }
}

module.exports = {
    getProfile,
    updateProfile
};
